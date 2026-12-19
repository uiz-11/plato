import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import { replacePreferences } from "@/lib/dal/tutor-memory"
import type { Db } from "@/lib/db/client"
import { createTestDb } from "@/test/db"

import { say, start } from "./actions"
import { idle, type CallDeps } from "./call"
import { seedV2 } from "./seed"

// v2 T009, SC-006 and D62: what the learner saves on Preferences is given to
// the tutor from the next lesson, through the real call, in any subject. A
// lesson keeps the texts it began with (D65), so a save during it changes
// nothing in it.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let deps: CallDeps
const clock = Date.parse("2026-12-18T12:00:00Z")

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-prefs-given-"))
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
  deps = { db, connection: chatgpt, now: () => clock }
  seedV2(
    db,
    {
      subjects: ["s1", "s2"].map((id) => ({
        id,
        points: [{ id: `${id}-p1`, text: "One" }],
        lessons: [{ id: `${id}-l1`, number: 1 }],
      })),
    },
    clock
  )
})

afterEach(async () => {
  await idle()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

const LEARNER = "MARK-LEARNER-7Q: likes tea"
const NOTES = "MARK-NOTES-3Z\nShort steps."
const lastInput = () =>
  JSON.stringify(fake.requestsTo("/v1/responses").at(-1)!.body)
const answer = () =>
  fake.respondWith({
    tutor: { pieces: [{ type: "question", text: "ok?" }] },
  })
const begin = async (lessonId: string) => {
  answer()
  start(deps, lessonId)
  await idle()
}
const send = async (lessonId: string, id: string) => {
  answer()
  say(deps, lessonId, { id, text: "hi" })
  await idle()
}

describe("what the learner saves on Preferences", () => {
  it("is not given in a lesson that began before the save, and is given in one that begins after it, in another subject", async () => {
    await begin("s1-l1")
    // Before the save the request holds neither (the markers are this test's own).
    expect(lastInput()).not.toContain("MARK-LEARNER-7Q")
    expect(lastInput()).not.toContain("MARK-NOTES-3Z")
    expect(
      replacePreferences({ learner: LEARNER, notes: NOTES }, db, clock)
    ).toMatchObject({ ok: true })

    // The lesson going on keeps the texts it began with.
    await send("s1-l1", "m-0000001")
    expect(lastInput()).not.toContain("MARK-LEARNER-7Q")
    expect(lastInput()).not.toContain("MARK-NOTES-3Z")

    // A lesson that begins after the save is given them, from its first call.
    await begin("s2-l1")
    expect(lastInput()).toContain("MARK-LEARNER-7Q: likes tea")
    expect(lastInput()).toContain("MARK-NOTES-3Z\\nShort steps.")
    await send("s2-l1", "m-0000002")
    expect(lastInput()).toContain("MARK-LEARNER-7Q: likes tea")
    expect(lastInput()).toContain("MARK-NOTES-3Z\\nShort steps.")
    expect(fake.requestsTo("/v1/responses")).toHaveLength(4)
  })
})
