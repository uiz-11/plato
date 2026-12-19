import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import type { Db } from "@/lib/db/client"
import { lesson } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { afterIdle } from "./after"
import { idle, type CallDeps } from "./call"
import { seedV2, type Seed } from "./seed"
import { opened, startFromBlock, tryAgain } from "./subject-actions"

// v2 T008, D84 and D85: what Today's blocks and the subject's page do.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let deps: CallDeps
const AT = Date.parse("2026-12-18T12:00:00Z")

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-subject-"))
  fake = new FakeChatGPT("https://chatgpt.fake.test")
  clearJwksCache()
  clearDiscoveryCache()
  const chatgpt = new ChatGPTConnection({
    db,
    store: new CredentialStore(join(dir, "credentials")),
    endpoints: fake.endpoints,
    fetch: fake.fetch,
    revoke: { sleep: async () => {} },
  })
  const { url } = chatgpt.beginAuthorization({ redirectUri: callbackUri(1455) })
  const r = await chatgpt.completeAuthorization(
    new URL(await fake.authorize(url)).searchParams
  )
  if (r.outcome !== "connected") throw new Error(r.outcome)
  deps = {
    db,
    connection: chatgpt,
    now: () => AT,
    afterTickMs: 20,
    prepare: false,
  }
})

afterEach(async () => {
  await idle()
  await afterIdle()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

const requests = () => fake.requestsTo("/v1/responses").length
const row = (id: string) =>
  db.select().from(lesson).where(eq(lesson.id, id)).get()!

const subject = (
  lessons: NonNullable<Seed["subjects"][0]["lessons"]>,
  allTaught = false
): Seed => ({
  subjects: [
    {
      id: "s1",
      name: "Istio",
      minutes: 15,
      points: [
        { id: "p1", text: "Proxies", taughtDay: "2026-12-17" },
        { id: "p2", text: "Rules", taughtDay: allTaught ? "2026-12-17" : null },
      ],
      lessons,
    },
  ],
})
const ended = {
  id: "l1",
  number: 1,
  started: true,
  ended: true,
  title: "Proxies",
  note: "{}",
}

describe("Try again and opening the page (D84)", () => {
  it("runs a stopped note again from both, and nothing while it runs or once nothing is stopped", async () => {
    seedV2(
      db,
      subject([
        {
          ...ended,
          note: undefined,
          afterFailure: "could_not_finish",
          afterRuns: 2,
        },
      ]),
      AT
    )
    fake.respondWith({
      tutor: {
        tool: "after",
        rawArguments: JSON.stringify({ question: "Why?" }),
        endHoldMs: 300,
      },
    })
    expect(opened(deps, "s1").body.started).toBe(true)
    expect(row("l1").afterFailure).toBeNull()
    expect(row("l1").afterRuns).toBe(0)
    await expect.poll(requests).toBe(1)
    // Running: neither starts a second one.
    expect(opened(deps, "s1").body.started).toBe(false)
    expect(tryAgain(deps, "s1").body.started).toBe(false)
  })

  it("resets a preparation's cap only on Try again, not on opening the page", () => {
    seedV2(
      db,
      subject([
        ended,
        {
          id: "l2",
          number: 2,
          title: "Rules",
          prepared: false,
          prepareFailure: "could_not_finish",
        },
      ]),
      AT
    )
    db.update(lesson)
      .set({ prepareTokens: 60_000 })
      .where(eq(lesson.id, "l2"))
      .run()
    fake.respondWith({ status: 500 })
    expect(opened(deps, "s1").body.started).toBe(true)
    expect(row("l2").prepareTokens).toBe(60_000)
    expect(row("l2").prepareFailure).toBeNull()
  })

  it("resets the cap when the learner presses Try again", () => {
    seedV2(
      db,
      subject([
        ended,
        {
          id: "l2",
          number: 2,
          title: "Rules",
          prepared: false,
          prepareFailure: "could_not_finish",
        },
      ]),
      AT
    )
    db.update(lesson)
      .set({ prepareTokens: 60_000 })
      .where(eq(lesson.id, "l2"))
      .run()
    fake.respondWith({ status: 500 })
    expect(tryAgain(deps, "s1").body.started).toBe(true)
    expect(row("l2").prepareTokens).toBe(0)
  })

  it("starts nothing when nothing is stopped", async () => {
    seedV2(db, subject([ended, { id: "l2", number: 2, title: "Rules" }]), AT)
    expect(opened(deps, "s1").body.started).toBe(false)
    expect(tryAgain(deps, "s1").body.started).toBe(false)
    await afterIdle()
    expect(requests()).toBe(0)
  })
})

describe("Start (D85)", () => {
  it("on Ready, pressed on two pages, starts one lesson and both open it", () => {
    seedV2(db, subject([ended, { id: "l2", number: 2, title: "Rules" }]), AT)
    fake.respondWith({ status: 500 })
    const a = startFromBlock(deps, "s1")
    const b = startFromBlock(deps, "s1")
    expect(a).toEqual({ status: 200, body: { lessonId: "l2" } })
    expect(b).toEqual({ status: 200, body: { lessonId: "l2" } })
    expect(row("l2").startedAt).toBe(AT)
  })

  it("with every point taught, makes one meeting on two pages, and both open it", () => {
    seedV2(db, subject([ended], true), AT)
    fake.respondWith({ status: 500 })
    const a = startFromBlock(deps, "s1")
    const b = startFromBlock(deps, "s1")
    expect(a.body.lessonId).toBeTruthy()
    expect(b.body.lessonId).toBe(a.body.lessonId)
    const made = db
      .select()
      .from(lesson)
      .where(eq(lesson.subjectId, "s1"))
      .all()
    expect(made).toHaveLength(2)
    expect(made.find((l) => l.number === 2)?.agreedAt).toBeNull()
  })

  it("without ChatGPT starts nothing", async () => {
    seedV2(db, subject([ended, { id: "l2", number: 2, title: "Rules" }]), AT)
    const off: CallDeps = {
      ...deps,
      connection: { ...deps.connection, activeRegistrationId: () => null },
    }
    expect(startFromBlock(off, "s1").status).toBe(409)
    expect(row("l2").startedAt).toBeNull()
    await idle()
    expect(requests()).toBe(0)
  })
})
