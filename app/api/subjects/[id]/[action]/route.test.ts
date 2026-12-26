import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { CallDeps } from "@/lib/tutor/call"
import { setDeleteHooks } from "@/lib/tutor/delete-hooks"
import { seedV2 } from "@/lib/tutor/seed"
import { createTestDb } from "@/test/db"

// The subject's delete action (v2.3 D12, D13): the action check, then the
// passcode, then the answers of `deleteSubject`.

let learner = true
let deps: CallDeps
vi.mock("@/lib/auth/learner", () => ({ isLearner: async () => learner }))
vi.mock(import("@/lib/db/client"), async (original) => ({
  ...(await original()),
  getDb: () => deps.db,
}))

import { POST } from "./route"

let t: ReturnType<typeof createTestDb>

beforeEach(() => {
  t = createTestDb()
  deps = { db: t.db, now: () => 0 } as unknown as CallDeps
  learner = true
  seedV2(t.db, {
    subjects: [{ id: "s1", name: "One", lessons: [{ id: "l1", number: 1 }] }],
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  setDeleteHooks({ reset: true })
  t.close()
})

const post = async (id: string, action: string) => {
  const res = await POST(
    new Request("http://plato.test/", { method: "POST" }),
    {
      params: Promise.resolve({ id, action }),
    }
  )
  return {
    status: res.status,
    body: await res.json(),
    store: res.headers.get("Cache-Control"),
  }
}
const count = () =>
  (
    t.db.$client.prepare("SELECT count(*) AS n FROM subject").get() as {
      n: number
    }
  ).n

describe("POST /api/subjects/<id>/delete", () => {
  it("deletes and answers 200, then 404 for the same id", async () => {
    expect(await post("s1", "delete")).toEqual({
      status: 200,
      body: { deleted: true, lessonIds: ["l1"] },
      store: "no-store",
    })
    expect(count()).toBe(0)
    expect(await post("s1", "delete")).toMatchObject({
      status: 404,
      body: { error: "No such subject" },
    })
  })

  it("answers 404 for an unknown id", async () => {
    expect(await post("nope", "delete")).toMatchObject({
      status: 404,
      body: { error: "No such subject" },
    })
    expect(count()).toBe(1)
  })

  it("answers 401 without the passcode and deletes nothing", async () => {
    learner = false
    expect(await post("s1", "delete")).toMatchObject({
      status: 401,
      body: { error: "Unlock Plato first" },
    })
    expect(count()).toBe(1)
  })

  it("answers 404 for an unknown action before the passcode", async () => {
    learner = false
    expect(await post("s1", "remove")).toMatchObject({
      status: 404,
      body: { error: "No such action" },
    })
    expect(count()).toBe(1)
  })

  it("answers 500 when the transaction fails, with the subject whole", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    setDeleteHooks({ failOnce: true })
    expect(await post("s1", "delete")).toMatchObject({
      status: 500,
      body: { error: "Couldn't delete" },
    })
    expect(count()).toBe(1)
    expect(await post("s1", "delete")).toMatchObject({ status: 200 })
  })
})
