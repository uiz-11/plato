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

import { say } from "./actions"
import { idle, type CallDeps } from "./call"
import { seedV2 } from "./seed"

// v2 T009, SC-006 and D62: what the learner saves on Preferences is given to
// the tutor in the next lesson, through the real call, in any subject.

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
        lessons: [{ id: `${id}-l1`, number: 1, started: true }],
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
const inputOf = (n: number) =>
  JSON.stringify(fake.requestsTo("/v1/responses")[n].body)
const send = async (lessonId: string, id: string) => {
  fake.respondWith({
    tutor: { pieces: [{ type: "question", text: "ok?" }] },
  })
  say(deps, lessonId, { id, text: "hi" })
  await idle()
}

describe("what the learner saves on Preferences", () => {
  it("is given in the next turn, in this subject and in another", async () => {
    await send("s1-l1", "m-0000001")
    // Before the save the request holds neither (the markers are this test's own).
    expect(inputOf(0)).not.toContain("MARK-LEARNER-7Q")
    expect(inputOf(0)).not.toContain("MARK-NOTES-3Z")
    expect(
      replacePreferences({ learner: LEARNER, notes: NOTES }, db, clock)
    ).toMatchObject({ ok: true })
    await send("s1-l1", "m-0000002")
    await send("s2-l1", "m-0000003")
    for (const n of [1, 2]) {
      expect(inputOf(n)).toContain("MARK-LEARNER-7Q: likes tea")
      expect(inputOf(n)).toContain("MARK-NOTES-3Z\\nShort steps.")
    }
    expect(fake.requestsTo("/v1/responses")).toHaveLength(3)
  })
})
