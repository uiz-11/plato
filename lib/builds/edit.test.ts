import Database from "better-sqlite3"
import { and, eq, max } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createBuild, loadBuild } from "@/lib/builder/store"
import { BUILD_STAGES, type BuildStage } from "@/lib/builder/types"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import type { ConnectionState } from "@/lib/chatgpt/state"
import { deleteRequest } from "@/lib/courses/delete"
import { build, buildStage, courseRequest } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"

import { editOffer, editRequest, editSeen, type EditDeps } from "./edit"
import { readBuiltManifest, withPublicationLock } from "./publication"
import {
  buildSavedRequest,
  cancelAppBuild,
  continueBuild,
  pauseBuild,
  rebuildFromStep,
  submitRequest,
} from "./requests"
import { activeBuilds } from "./view"

// Editing a request (v1.5 FR-005, FR-006; tasks T005), for each state of the
// wireframes' table B, counted from the fixture model's calls.

const OLD = "Old words about calendars and the extra day in February"
const NEW = "New words about orbits and why a year is not whole days"

let h: Harness
let deps: EditDeps
let connState: ConnectionState
let pokes: number

beforeEach(() => {
  h = createHarness()
  connState = "connected"
  pokes = 0
  deps = {
    db: h.db,
    connection: {
      status: () => {
        const id = h.conn.active
        const active = id
          ? { id, usageLimited: h.conn.blocked.get(id) === "usage_limit" }
          : null
        return { state: id ? connState : "not_connected", active }
      },
      clearUsageLimit: (id) => {
        if (h.conn.blocked.get(id) === "usage_limit") h.conn.blocked.delete(id)
      },
    },
    runner: {
      poke: () => {
        pokes++
      },
      approveRepeat: (id) => h.runner.approveRepeat(id),
      wakeRetry: (id) => h.runner.wakeRetry(id),
      cancel: (id) => h.runner.cancel(id),
      carryWorkspace: (from, to, stage) =>
        h.runner.carryWorkspace(from, to, stage),
      dropWorkspace: (id) => h.runner.dropWorkspace(id),
      replace: (id, create) => h.runner.replace(id, create),
      exclusive: (write) => h.runner.exclusive(write),
    },
    catalog: () => ({ published: readBuiltManifest(h.roots.built) }),
    now: () => ++h.clock.t,
  }
})
afterEach(() => h.close())

const providerError = (kind: ConstructorParameters<typeof ProviderError>[0]) =>
  new ProviderError(kind, emptyDiagnostics())

/** A request with the old text, playing the fixture; its build queued. */
function submit(knobs?: Parameters<Harness["adopt"]>[2]) {
  const r = submitRequest(deps, OLD)
  h.adopt(r.requestId, "leap-years", knobs)
  const buildId = r.build.ok ? r.build.buildId : null
  return { requestId: r.requestId, buildId: buildId! }
}

const textOf = (requestId: string) =>
  h.db.select().from(courseRequest).where(eq(courseRequest.id, requestId)).get()
    ?.text
const row = (id: string) =>
  h.db.select().from(build).where(eq(build.id, id)).get()!
const snap = (id: string) => JSON.stringify([loadBuild(h.db, id), row(id)])
const buildCount = () => h.db.select().from(build).all().length
const seen = (requestId: string) => editSeen(h.db, requestId)
/** The model request bodies of one build, with their tasks. */
const bodiesOf = (buildId: string) =>
  h.calls
    .map((c, i) => ({ ...c, body: h.bodies[i] }))
    .filter((c) => c.buildId === buildId)

/** Text-only save; asserts it saved and changed nothing else. */
async function expectSaves(requestId: string, buildId: string | null) {
  const before = buildId ? row(buildId) : null
  const calls = h.calls.length
  const count = buildCount()
  expect(
    await editRequest(deps, requestId, NEW, seen(requestId), false)
  ).toEqual({ ok: true, buildId: null, usageLimited: false })
  expect(textOf(requestId)).toBe(NEW)
  expect(h.calls.length).toBe(calls)
  expect(buildCount()).toBe(count)
  if (buildId) {
    const after = row(buildId)
    expect([
      after.id,
      after.state,
      after.queueOrder,
      after.pauseReason,
    ]).toEqual([
      before!.id,
      before!.state,
      before!.queueOrder,
      before!.pauseReason,
    ])
  }
}

/** The build's first call has the new text, and none has the old. */
function expectNewTextOnly(buildId: string) {
  const bodies = bodiesOf(buildId)
  expect(bodies.length).toBeGreaterThan(0)
  expect(bodies[0].task).toBe("draft key questions")
  expect(bodies[0].body).toContain(NEW)
  for (const b of bodies) expect(b.body, b.task).not.toContain(OLD)
}

/** Started, then paused by Plato at Research for a usage limit. */
async function pausedAtResearch(): Promise<ReturnType<typeof submit>> {
  const r = submit()
  const base = h.calls.length
  h.hook.fn = (n) => {
    if (n === base + 5) throw providerError("usage_limit")
  }
  await h.drain()
  h.hook.fn = null
  expect(loadBuild(h.db, r.buildId)).toMatchObject({
    state: "paused",
    stage: "research",
    pauseReason: "usage_limit",
  })
  return r
}

/** Started, then paused by the learner during Research. */
async function learnerPausedAtResearch() {
  const r = submit()
  const base = h.calls.length
  h.hook.fn = (n) => {
    if (n === base + 5)
      expect(pauseBuild(deps, r.buildId)).toEqual({ ok: true })
  }
  await h.drain()
  h.hook.fn = null
  expect(loadBuild(h.db, r.buildId)).toMatchObject({
    state: "paused",
    pauseReason: "learner",
  })
  return r
}

/** As v1.4's tests do: the paused build failed for good at Research. */
function failAtResearch(id: string) {
  h.db
    .update(buildStage)
    .set({ status: "failed" })
    .where(and(eq(buildStage.buildId, id), eq(buildStage.stage, "research")))
    .run()
  h.db
    .update(build)
    .set({
      state: "not_built",
      pauseReason: null,
      notBuiltReason: "Research found no usable sources",
      finishedAt: h.clock.t,
    })
    .where(eq(build.id, id))
    .run()
}

describe("Save: states that start from Key questions and started no step", () => {
  it("a Not started request saves with 0 calls, and its build later gets the new text", async () => {
    h.conn.active = null
    const r = submit()
    expect(r.buildId).toBeNull()
    expect(seen(r.requestId)).toEqual({
      buildId: null,
      state: null,
      started: false,
    })
    await expectSaves(r.requestId, null)
    h.conn.active = "r1"
    // Build course on the tile.
    const started = buildSavedRequest(deps, r.requestId)
    if (!started.ok) throw new Error(started.reason)
    await h.drain()
    expectNewTextOnly(started.buildId)
  }, 60_000)

  it("a Queued build from Key questions keeps its place, state and id, and runs with the new text", async () => {
    const r = submit()
    await expectSaves(r.requestId, r.buildId)
    await h.drain()
    expectNewTextOnly(r.buildId)
    expect(loadBuild(h.db, r.buildId).state).toBe("done")
  }, 60_000)

  it("a build the learner paused while queued saves, and runs with the new text after Continue", async () => {
    const r = submit()
    expect(pauseBuild(deps, r.buildId)).toEqual({ ok: true })
    expect(seen(r.requestId)).toMatchObject({ state: "paused", started: false })
    await expectSaves(r.requestId, r.buildId)
    await h.drain()
    expect(h.calls).toHaveLength(0)
    expect(continueBuild(deps, r.buildId)).toEqual({ ok: true })
    await h.drain()
    expectNewTextOnly(r.buildId)
  }, 60_000)

  it("a build Plato paused while queued (no usable connection at the front) saves, and resumes with the new text", async () => {
    const r = submit()
    h.conn.active = null
    await h.runner.tick()
    expect(loadBuild(h.db, r.buildId).state).toBe("paused")
    expect(row(r.buildId).pauseReason).not.toBe("learner")
    expect(seen(r.requestId)).toMatchObject({ state: "paused", started: false })
    await expectSaves(r.requestId, r.buildId)
    h.conn.active = "r1"
    await h.drain()
    expectNewTextOnly(r.buildId)
  }, 60_000)

  it("a build queued again by Continue before a step started saves", async () => {
    const r = submit()
    pauseBuild(deps, r.buildId)
    expect(continueBuild(deps, r.buildId)).toEqual({ ok: true })
    expect(seen(r.requestId)).toEqual({
      buildId: r.buildId,
      state: "queued",
      started: false,
    })
    await expectSaves(r.requestId, r.buildId)
    await h.drain()
    expectNewTextOnly(r.buildId)
  }, 60_000)

  it("a build queued again by Rebuild from a step… from Key questions saves", async () => {
    const r = await pausedAtResearch()
    const kq = await rebuildFromStep(deps, r.buildId, "key_questions")
    if (!kq.ok) throw new Error(kq.reason)
    expect(seen(r.requestId)).toEqual({
      buildId: kq.buildId,
      state: "queued",
      started: false,
    })
    await expectSaves(r.requestId, kq.buildId)
    await h.drain()
    expectNewTextOnly(kq.buildId)
  }, 60_000)
})

describe("Save and rebuild: a step started, or Not built", () => {
  const cases: [string, () => Promise<ReturnType<typeof submit>>][] = [
    ["Paused by the learner after a step started", learnerPausedAtResearch],
    [
      "Paused by Plato for a usage limit after a step started",
      pausedAtResearch,
    ],
    [
      "Not built at Key questions (all attempts used)",
      async () => {
        const r = submit({
          answer: (task, v) =>
            task === "draft key questions" ? { ...v, questions: ["Why?"] } : v,
        })
        await h.drain()
        expect(loadBuild(h.db, r.buildId)).toMatchObject({
          state: "not_built",
          stage: "key_questions",
        })
        h.adopt(r.requestId, "leap-years")
        return r
      },
    ],
    [
      "Not built at Research",
      async () => {
        const r = await pausedAtResearch()
        failAtResearch(r.buildId)
        return r
      },
    ],
    [
      "Queued by Continue after a step started",
      async () => {
        const r = await learnerPausedAtResearch()
        expect(continueBuild(deps, r.buildId)).toEqual({ ok: true })
        expect(loadBuild(h.db, r.buildId).state).toBe("queued")
        return r
      },
    ],
    ...(["scope", "research"] as const).map(
      (stage) =>
        [
          `Queued by Rebuild from a step… from ${stage}`,
          async () => {
            const r = await pausedAtResearch()
            const again = await rebuildFromStep(deps, r.buildId, stage)
            if (!again.ok) throw new Error(again.reason)
            return { requestId: r.requestId, buildId: again.buildId }
          },
        ] as [string, () => Promise<ReturnType<typeof submit>>]
    ),
  ]

  it.each(cases)(
    "%s: Save writes nothing and returns rebuild; Save and rebuild starts over from Key questions with the new text",
    async (_, make) => {
      const r = await make()
      const old = r.buildId
      const was = seen(r.requestId)
      expect(was).toMatchObject({ buildId: old, started: true })
      expect(editOffer(was, false)).toBe("rebuild")

      // Save (or Not now): declining makes 0 calls and changes nothing.
      const before = snap(old)
      const calls = h.calls.length
      const count = buildCount()
      expect(await editRequest(deps, r.requestId, NEW, was, false)).toEqual({
        ok: false,
        reason: "rebuild",
      })
      expect(textOf(r.requestId)).toBe(OLD)
      expect(snap(old)).toBe(before)
      expect(buildCount()).toBe(count)
      expect(h.calls.length).toBe(calls)

      // Save and rebuild.
      const oldState = loadBuild(h.db, old).state
      const res = await editRequest(deps, r.requestId, NEW, was, true)
      if (!res.ok || !res.buildId) throw new Error(JSON.stringify(res))
      expect(textOf(r.requestId)).toBe(NEW)
      expect(buildCount()).toBe(count + 1)
      expect(loadBuild(h.db, old).state).toBe(
        oldState === "not_built" ? "not_built" : "cancelled"
      )
      const fresh = loadBuild(h.db, res.buildId)
      expect([fresh.state, fresh.stage, fresh.targetKind]).toEqual([
        "queued",
        "key_questions",
        "outline",
      ])
      for (const s of BUILD_STAGES)
        expect(fresh.stages[s as BuildStage], s).toMatchObject({
          status: "waiting",
          attempts: 0,
        })
      // At the end of the queue.
      const top = h.db
        .select({ q: max(build.queueOrder) })
        .from(build)
        .get()!
      expect(row(res.buildId).queueOrder).toBe(top.q)
      expect(row(res.buildId).startOverOf).toBe(old)

      await h.drain()
      expect(loadBuild(h.db, res.buildId).state).toBe("done")
      expectNewTextOnly(res.buildId)
      const tasks = bodiesOf(res.buildId).map((b) => b.task)
      // Every step ran again: Key questions, Scope and Research.
      for (const t of [
        "draft key questions",
        "outline the course",
        "find sources",
      ])
        expect(tasks).toContain(t)
      // Key questions' own calls carry the text the steps after it use.
      for (const b of bodiesOf(res.buildId).filter(
        (b) => b.task === "draft key questions"
      ))
        expect(b.body).toContain(NEW)
    },
    60_000
  )

  it("a request Key questions declined rebuilds with the new text, and Key questions receives it", async () => {
    const r = submit({ decline: "Plato does not teach this" })
    await h.drain()
    expect(loadBuild(h.db, r.buildId)).toMatchObject({
      state: "not_built",
      stage: "key_questions",
    })
    const was = seen(r.requestId)
    expect(editOffer(was, false)).toBe("rebuild")
    h.adopt(r.requestId, "leap-years")
    const res = await editRequest(deps, r.requestId, NEW, was, true)
    if (!res.ok || !res.buildId) throw new Error(JSON.stringify(res))
    await h.drain()
    expectNewTextOnly(res.buildId)
    expect(loadBuild(h.db, res.buildId).state).toBe("done")
  }, 60_000)
})

describe("refusals write nothing", () => {
  /** Asserts the call wrote nothing and made no model call. */
  async function expectNothingWritten(
    r: { requestId: string; buildId: string | null },
    call: () => Promise<unknown>,
    expected: unknown
  ) {
    const before = r.buildId ? snap(r.buildId) : null
    const text = textOf(r.requestId)
    const calls = h.calls.length
    const count = buildCount()
    expect(await call()).toEqual(expected)
    expect(textOf(r.requestId)).toBe(text)
    if (r.buildId) expect(snap(r.buildId)).toBe(before)
    expect(buildCount()).toBe(count)
    expect(h.calls.length).toBe(calls)
  }

  it("unchanged text after trimming", async () => {
    const r = submit()
    for (const rebuild of [false, true])
      await expectNothingWritten(
        r,
        () =>
          editRequest(
            deps,
            r.requestId,
            `  ${OLD}\n`,
            seen(r.requestId),
            rebuild
          ),
        { ok: false, reason: "unchanged" }
      )
  })

  it("a Building or pausing build", async () => {
    const r = submit()
    const results: unknown[] = []
    h.hook.fn = async (n) => {
      if (n === 1) {
        const s = seen(r.requestId)
        expect(s).toMatchObject({ state: "building", started: true })
        expect(editOffer(s, false)).toBeNull()
        results.push(await editRequest(deps, r.requestId, NEW, s, true))
        expect(pauseBuild(deps, r.buildId)).toEqual({ ok: true })
        expect(row(r.buildId).pauseRequestedAt).not.toBeNull()
        results.push(
          await editRequest(deps, r.requestId, NEW, seen(r.requestId), false)
        )
      }
    }
    await h.drain()
    expect(results).toEqual([
      { ok: false, reason: "not_offered" },
      { ok: false, reason: "not_offered" },
    ])
    expect(textOf(r.requestId)).toBe(OLD)
    expect(buildCount()).toBe(1)
  }, 60_000)

  it("a request whose outline published", async () => {
    const r = submit()
    await h.drain()
    expect(loadBuild(h.db, r.buildId).state).toBe("done")
    await expectNothingWritten(
      r,
      () => editRequest(deps, r.requestId, NEW, seen(r.requestId), true),
      { ok: false, reason: "not_offered" }
    )

    // Listed in the catalog while its build is still paused (recovery).
    const p = await pausedAtResearch()
    const real = deps.catalog
    deps.catalog = () => ({
      published: [...real().published, { requestId: p.requestId }] as never,
    })
    await expectNothingWritten(
      p,
      () => editRequest(deps, p.requestId, NEW, seen(p.requestId), true),
      { ok: false, reason: "not_offered" }
    )
  }, 60_000)

  it("an older build a later build replaced", async () => {
    const r = await pausedAtResearch()
    failAtResearch(r.buildId)
    const opened = seen(r.requestId)
    const later = await rebuildFromStep(deps, r.buildId, "scope")
    if (!later.ok) throw new Error(later.reason)
    await expectNothingWritten(
      r,
      () => editRequest(deps, r.requestId, NEW, opened, true),
      { ok: false, reason: "changed", now: seen(r.requestId) }
    )
    expect(seen(r.requestId).buildId).toBe(later.buildId)
  }, 60_000)

  describe("a build that changed since the dialog opened, returning the new state", () => {
    it("started in another tab", async () => {
      const r = submit()
      const opened = seen(r.requestId)
      await h.runner.tick() // start
      const now = seen(r.requestId)
      expect(now).toEqual({
        buildId: r.buildId,
        state: "building",
        started: true,
      })
      await expectNothingWritten(
        r,
        () => editRequest(deps, r.requestId, NEW, opened, false),
        { ok: false, reason: "changed", now }
      )
    })

    it("cancelled", async () => {
      const r = submit()
      const opened = seen(r.requestId)
      await cancelAppBuild(deps, r.buildId)
      await expectNothingWritten(
        r,
        () => editRequest(deps, r.requestId, NEW, opened, false),
        {
          ok: false,
          reason: "changed",
          now: { buildId: null, state: null, started: false },
        }
      )
    })

    it("paused by Plato after starting", async () => {
      const r = submit()
      const opened = seen(r.requestId)
      h.hook.fn = (n) => {
        if (n === 1) throw providerError("usage_limit")
      }
      await h.drain()
      h.hook.fn = null
      const now = seen(r.requestId)
      expect(now).toEqual({
        buildId: r.buildId,
        state: "paused",
        started: true,
      })
      // Save on the queued state it opened on, and Save and rebuild too.
      for (const rebuild of [false, true])
        await expectNothingWritten(
          r,
          () => editRequest(deps, r.requestId, NEW, opened, rebuild),
          { ok: false, reason: "changed", now }
        )
    }, 60_000)

    it("only its state changed: a build queued by Continue after a step started begins running", async () => {
      const r = await learnerPausedAtResearch()
      expect(continueBuild(deps, r.buildId)).toEqual({ ok: true })
      const opened = seen(r.requestId)
      expect(opened).toEqual({
        buildId: r.buildId,
        state: "queued",
        started: true,
      })
      await h.runner.tick() // start
      const now = seen(r.requestId)
      expect(now).toEqual({ ...opened, state: "building" })
      await expectNothingWritten(
        r,
        () => editRequest(deps, r.requestId, NEW, opened, true),
        { ok: false, reason: "changed", now }
      )
    }, 60_000)

    it("only started changed: paused by Plato while queued, then resumed and paused by Plato again after starting", async () => {
      const r = submit()
      h.conn.active = null
      await h.runner.tick()
      const opened = seen(r.requestId)
      expect(opened).toMatchObject({ state: "paused", started: false })
      h.conn.active = "r1"
      h.hook.fn = (n) => {
        if (n === 1) throw providerError("usage_limit")
      }
      await h.drain()
      h.hook.fn = null
      const now = seen(r.requestId)
      expect(now).toEqual({ ...opened, started: true })
      await expectNothingWritten(
        r,
        () => editRequest(deps, r.requestId, NEW, opened, false),
        { ok: false, reason: "changed", now }
      )
    }, 60_000)

    it("only the build changed: another tab rebuilt it from Scope, and the new build is paused too", async () => {
      const r = await pausedAtResearch()
      const opened = seen(r.requestId)
      const other = await rebuildFromStep(deps, r.buildId, "scope")
      if (!other.ok) throw new Error(other.reason)
      expect(pauseBuild(deps, other.buildId)).toEqual({ ok: true })
      const now = seen(r.requestId)
      expect(now).toEqual({ ...opened, buildId: other.buildId })
      await expectNothingWritten(
        { requestId: r.requestId, buildId: other.buildId },
        () => editRequest(deps, r.requestId, NEW, opened, true),
        { ok: false, reason: "changed", now }
      )
    }, 60_000)

    it("paused by Plato while queued, then resumed by itself", async () => {
      const r = submit()
      h.conn.active = null
      await h.runner.tick()
      const opened = seen(r.requestId)
      expect(opened).toEqual({
        buildId: r.buildId,
        state: "paused",
        started: false,
      })
      h.conn.active = "r1"
      await h.runner.tick() // resumes by itself
      const now = seen(r.requestId)
      expect(now.buildId).toBe(r.buildId)
      expect(now.state).not.toBe("paused")
      await expectNothingWritten(
        r,
        () => editRequest(deps, r.requestId, NEW, opened, false),
        { ok: false, reason: "changed", now }
      )
    })
  })

  it("Save and rebuild with no usable connection", async () => {
    const r = await pausedAtResearch()
    connState = "needs_reconnecting"
    await expectNothingWritten(
      r,
      () => editRequest(deps, r.requestId, NEW, seen(r.requestId), true),
      { ok: false, reason: "connection", state: "needs_reconnecting" }
    )
  }, 60_000)
})

describe("the queue, faults and races", () => {
  it("a rebuild lands behind another request's queued build", async () => {
    const r = await pausedAtResearch()
    const other = submit()
    const res = await editRequest(
      deps,
      r.requestId,
      NEW,
      seen(r.requestId),
      true
    )
    if (!res.ok || !res.buildId) throw new Error(JSON.stringify(res))
    const order = activeBuilds(h.db, h.clock.t).map((b) => b.id)
    expect(order.indexOf(other.buildId)).toBeGreaterThanOrEqual(0)
    expect(order.indexOf(other.buildId)).toBeLessThan(
      order.indexOf(res.buildId)
    )
    expect(row(res.buildId).queueOrder!).toBeGreaterThan(
      row(other.buildId).queueOrder!
    )
  }, 60_000)

  it("a fault creating the new build leaves the text and the old build as they were", async () => {
    const r = await pausedAtResearch()
    const before = snap(r.buildId)
    const opened = seen(r.requestId)
    // Fault point: the new build's row cannot be written.
    h.db.$client.exec(
      "CREATE TRIGGER fault_new_build BEFORE INSERT ON build BEGIN SELECT RAISE(ABORT, 'fault: new build'); END"
    )
    await expect(
      editRequest(deps, r.requestId, NEW, opened, true)
    ).rejects.toThrow("fault: new build")
    expect(textOf(r.requestId)).toBe(OLD)
    expect(snap(r.buildId)).toBe(before)
    expect(buildCount()).toBe(1)
    h.db.$client.exec("DROP TRIGGER fault_new_build")
    // Nothing half-done: the same dialog state still works.
    const res = await editRequest(deps, r.requestId, NEW, opened, true)
    expect(res).toMatchObject({ ok: true })
  }, 60_000)

  it("the same dialog state sent twice makes exactly one new build, and the second is refused as changed", async () => {
    const r = await pausedAtResearch()
    const opened = seen(r.requestId)
    const [a, b] = await Promise.all([
      editRequest(deps, r.requestId, NEW, opened, true),
      editRequest(deps, r.requestId, NEW, opened, true),
    ])
    if (!a.ok || !a.buildId) throw new Error(JSON.stringify(a))
    expect(b).toEqual({
      ok: false,
      reason: "changed",
      now: { buildId: a.buildId, state: "queued", started: false },
    })
    expect(buildCount()).toBe(2)
  }, 60_000)

  it("a request deleted in another tab is refused with nothing written", async () => {
    const r = submit()
    const opened = seen(r.requestId)
    expect(
      await deleteRequest(
        {
          db: h.db,
          runner: h.runner,
          roots: h.roots,
          sources: h.sources,
          now: () => ++h.clock.t,
        },
        r.requestId
      )
    ).toEqual({ ok: true })
    for (const rebuild of [false, true])
      expect(
        await editRequest(deps, r.requestId, NEW, opened, rebuild)
      ).toEqual({ ok: false, reason: "changed", now: null })
    expect(h.db.select().from(courseRequest).all()).toHaveLength(0)
    expect(buildCount()).toBe(0)
    expect(h.calls).toHaveLength(0)
  })
})

describe("QA follow-ups (PR #198)", () => {
  it("a state that offers Save only saves even when asked to rebuild (D46)", async () => {
    const r = submit()
    pokes = 0
    const count = buildCount()
    const before = row(r.buildId)
    expect(
      await editRequest(
        deps,
        r.requestId,
        `  ${NEW}  `,
        seen(r.requestId),
        true
      )
    ).toEqual({ ok: true, buildId: null, usageLimited: false })
    // Saved trimmed, with no new build, no cancel and no poke.
    expect(textOf(r.requestId)).toBe(NEW)
    expect(buildCount()).toBe(count)
    expect(row(r.buildId).state).toBe(before.state)
    expect(row(r.buildId).queueOrder).toBe(before.queueOrder)
    expect(pokes).toBe(0)
  })

  it("pokes the runner once after a rebuild", async () => {
    const r = await pausedAtResearch()
    pokes = 0
    const res = await editRequest(
      deps,
      r.requestId,
      NEW,
      seen(r.requestId),
      true
    )
    expect(res).toMatchObject({ ok: true })
    expect(pokes).toBe(1)
  }, 60_000)

  it("waits for a publication holding the lock, and sees the outline it published", async () => {
    const r = await pausedAtResearch()
    const opened = seen(r.requestId)
    let listed = false
    const real = deps.catalog
    deps.catalog = () => ({
      published: [
        ...real().published,
        ...(listed ? [{ requestId: r.requestId }] : []),
      ] as never,
    })
    let release!: () => void
    const held = withPublicationLock(h.roots.built, async () => {
      await new Promise<void>((done) => (release = done))
      // The outline commits before the lock is let go.
      listed = true
    })
    let settled = false
    const edit = editRequest(deps, r.requestId, NEW, opened, true).finally(
      () => (settled = true)
    )
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(settled).toBe(false)
    expect(textOf(r.requestId)).toBe(OLD)
    release()
    await held
    expect(await edit).toEqual({ ok: false, reason: "not_offered" })
    expect(textOf(r.requestId)).toBe(OLD)
    expect(loadBuild(h.db, r.buildId).state).toBe("paused")
  }, 60_000)

  it("no other connection writes between the re-read and the write", async () => {
    const r = submit()
    const other = new Database(h.dbPath)
    other.pragma("busy_timeout = 0")
    let refused: unknown = null
    const real = deps.catalog
    // Read inside the transaction, after the request and build are re-read.
    deps.catalog = () => {
      try {
        other
          .prepare("UPDATE course_request SET text = ? WHERE id = ?")
          .run("Words another process wrote meanwhile", r.requestId)
      } catch (error) {
        refused = error
      }
      return real()
    }
    try {
      expect(
        await editRequest(deps, r.requestId, NEW, seen(r.requestId), false)
      ).toMatchObject({ ok: true })
    } finally {
      other.close()
    }
    expect((refused as { code?: string } | null)?.code).toMatch(/^SQLITE_BUSY/)
    expect(textOf(r.requestId)).toBe(NEW)
  })

  it("only the request's in-app outline build counts, not a newer operator build", async () => {
    const r = submit()
    const opened = seen(r.requestId)
    expect(opened).toMatchObject({ buildId: r.buildId, state: "queued" })
    // An ended operator build, newer than the app build (it cannot be
    // active beside it).
    const top = h.db
      .select({ seq: max(build.seq) })
      .from(build)
      .get()!.seq!
    h.db
      .insert(build)
      .values({
        id: "operator-build",
        seq: top + 1,
        requestId: r.requestId,
        origin: "operator",
        state: "not_built",
        notBuiltReason: "Stopped",
        finishedAt: h.clock.t + 1,
        targetKind: "outline",
        createdAt: ++h.clock.t,
        updatedAt: h.clock.t,
      })
      .run()
    expect(seen(r.requestId)).toEqual(opened)
    expect(await editRequest(deps, r.requestId, NEW, opened, false)).toEqual({
      ok: true,
      buildId: null,
      usageLimited: false,
    })
    expect(textOf(r.requestId)).toBe(NEW)
  })

  it("only the request's in-app outline build counts, not a newer lesson build", async () => {
    const r = submit()
    const opened = seen(r.requestId)
    expect(opened).toMatchObject({ buildId: r.buildId, state: "queued" })
    // An active lesson build of the same request, newer.
    createBuild(
      h.db,
      {
        id: "lesson-build",
        requestId: r.requestId,
        origin: "app",
        targetKind: "lesson",
        targetId: "l1",
        courseId: "some-course",
      },
      ++h.clock.t
    )
    expect(seen(r.requestId)).toEqual(opened)
    expect(await editRequest(deps, r.requestId, NEW, opened, false)).toEqual({
      ok: true,
      buildId: null,
      usageLimited: false,
    })
    expect(textOf(r.requestId)).toBe(NEW)
  })
})
