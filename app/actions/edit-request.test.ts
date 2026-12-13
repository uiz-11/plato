import { randomUUID } from "node:crypto"

import { and, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createBuild, loadBuild } from "@/lib/builder/store"
import { editSeen } from "@/lib/builds/edit"
import { getBuildPage } from "@/lib/dal/builds"
import { getLibraryView } from "@/lib/dal/library"
import { getTodayView } from "@/lib/dal/today"
import type { Db } from "@/lib/db/client"
import { build, buildStage, courseRequest } from "@/lib/db/schema"
import { lockGate, setNow, setupDal } from "@/test/dal"

import { editRequest } from "./requests"

// The `editRequest` server action (v1.5 FR-005, FR-006; tasks T005): New
// request's text rules, and what the build page, Today and Library show.

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))
const cache = vi.hoisted(() => ({ refresh: vi.fn(), revalidatePath: vi.fn() }))
vi.mock("next/cache", () => cache)

let db: Db
let close: () => void
let at: number

const g = globalThis as { __platoChatgpt?: unknown; __platoRunner?: unknown }

beforeEach(() => {
  delete g.__platoChatgpt
  delete g.__platoRunner
  ;({ db, close } = setupDal())
  at = setNow("2026-11-24T12:00:00Z")
  cache.revalidatePath.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

const OLD = "How do tides follow the moon around the bay?"

/** A request, with a queued outline build unless `bare`. */
function request(bare = false) {
  const requestId = randomUUID()
  db.insert(courseRequest)
    .values({ id: requestId, text: OLD, createdAt: at })
    .run()
  if (bare) return { requestId, buildId: null }
  const buildId = randomUUID()
  createBuild(
    db,
    { id: buildId, requestId, origin: "app", targetKind: "outline" },
    at
  )
  return { requestId, buildId }
}
const textOf = (id: string) =>
  db.select().from(courseRequest).where(eq(courseRequest.id, id)).get()!.text

describe("editRequest: the text rules (New request's)", () => {
  it.each([
    ["9 characters after trimming", `  ${"x".repeat(9)}  `, /at least 10/],
    ["2,001 characters after trimming", ` ${"x".repeat(2001)} `, /2,000/],
    ["not text", 42, /./],
  ])(
    "refuses %s with New request's message, writing nothing",
    async (_, text, msg) => {
      const r = request()
      const before = JSON.stringify(loadBuild(db, r.buildId!))
      const res = await editRequest(
        r.requestId,
        text,
        editSeen(db, r.requestId)
      )
      expect(res).toMatchObject({ ok: false, reason: "invalid" })
      expect(!res.ok && "error" in res && res.error).toMatch(msg)
      expect(textOf(r.requestId)).toBe(OLD)
      expect(JSON.stringify(loadBuild(db, r.buildId!))).toBe(before)
    }
  )

  it.each([
    ["10", 10],
    ["2,000", 2000],
  ])("saves %s characters after trimming, trimmed", async (_, n) => {
    const r = request()
    const text = "y".repeat(n)
    expect(
      await editRequest(r.requestId, `\n ${text}  `, editSeen(db, r.requestId))
    ).toEqual({ ok: true, buildId: null, usageLimited: false })
    expect(textOf(r.requestId)).toBe(text)
  })

  it("refuses bad ids and dialog states", async () => {
    const r = request()
    await expect(
      editRequest(r.requestId, "Long enough text", { buildId: 1 })
    ).rejects.toThrow()
    await expect(
      editRequest(42, "Long enough text", editSeen(db, r.requestId))
    ).rejects.toThrow()
    expect(textOf(r.requestId)).toBe(OLD)
  })
})

describe("editRequest: shown (plan: Shown)", () => {
  const NEW = "Why does the bay have two tides a day, not one?"

  it("the build page, Today and Library read the new text on their next render", async () => {
    const queued = request()
    const notStarted = request(true)
    for (const r of [queued, notStarted])
      expect(
        await editRequest(r.requestId, NEW, editSeen(db, r.requestId))
      ).toMatchObject({ ok: true })
    // The action revalidates the three paths.
    expect(cache.revalidatePath.mock.calls).toEqual(
      expect.arrayContaining([
        ["/builds/[buildId]", "page"],
        ["/"],
        ["/library"],
      ])
    )

    const page = await getBuildPage(queued.buildId!)
    expect(page!.detail.request).toBe(NEW)
    const today = await getTodayView()
    const library = await getLibraryView()
    for (const view of [today, library]) {
      const rows = [...view.builds, ...view.requested]
      expect(rows.find((x) => x.id === queued.requestId)!.text).toBe(NEW)
      expect(rows.find((x) => x.id === notStarted.requestId)!.text).toBe(NEW)
      expect(JSON.stringify(view)).not.toContain(OLD)
    }
    expect(JSON.stringify(page)).not.toContain(OLD)
    // The build kept its place.
    expect(
      db.select().from(build).where(eq(build.id, queued.buildId!)).get()!.state
    ).toBe("queued")
  })
})

describe("editRequest: guards", () => {
  /** A build paused after Key questions started: it offers Save and rebuild. */
  function startedAndPaused() {
    const r = request()
    db.update(build)
      .set({ state: "paused", pauseReason: "learner" })
      .where(eq(build.id, r.buildId!))
      .run()
    db.update(buildStage)
      .set({ attempts: 1, status: "paused" })
      .where(
        and(
          eq(buildStage.buildId, r.buildId!),
          eq(buildStage.stage, "key_questions")
        )
      )
      .run()
    return r
  }

  it("without the rebuild argument, it is Save: a state that needs a rebuild saves nothing and starts no build", async () => {
    const r = startedAndPaused()
    const before = JSON.stringify(loadBuild(db, r.buildId!))
    expect(
      await editRequest(
        r.requestId,
        "Why does the bay have two tides a day?",
        editSeen(db, r.requestId)
      )
    ).toEqual({ ok: false, reason: "rebuild" })
    expect(textOf(r.requestId)).toBe(OLD)
    expect(JSON.stringify(loadBuild(db, r.buildId!))).toBe(before)
    expect(db.select().from(build).all()).toHaveLength(1)
  })

  it("redirects to /unlock and writes nothing without the learner's session", async () => {
    const r = request()
    lockGate()
    const error = await editRequest(
      r.requestId,
      "Why does the bay have two tides a day?",
      editSeen(db, r.requestId)
    ).then(
      () => null,
      (e: unknown) => e as { digest?: string }
    )
    expect(error?.digest?.split(";")[2]).toBe("/unlock")
    expect(textOf(r.requestId)).toBe(OLD)
    expect(cache.revalidatePath).not.toHaveBeenCalled()
  })
})
