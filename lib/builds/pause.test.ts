// A learner's pause and Continue, through the runner with the fixture model
// (v1.4 T005; plan "Pause", "The queue"; decisions D31–D34).

import { existsSync } from "node:fs"
import { join } from "node:path"

import { and, asc, eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CHECKED_PATH } from "@/lib/builder/evidence"
import { applyEvent, loadBuild, StepStore } from "@/lib/builder/store"
import { Workspace } from "@/lib/builder/workspace"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { readRequestBuilds, readRequests } from "@/lib/dal/load"
import {
  build,
  buildActivity,
  buildNotice,
  buildStage,
  buildStep,
} from "@/lib/db/schema"
import { requestStatus } from "@/lib/engine/status"
import { fixturePage } from "@/scripts/lib/builder-eval"
import { createHarness, type Harness } from "@/test/runner"

import { BRIEF_OUTAGE_MS, defaultSleep } from "./drive"
import { appPublisher, readBuiltManifest } from "./publication"
import { enqueuePartBuild, frontOfQueue } from "./queue"
import { continueBuild, pauseBuild, type ActionDeps } from "./requests"
import { activeBuilds, buildDetail, buildsVersion } from "./view"

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await h.runner.stop()
  h.close()
})

const state = (id: string) => loadBuild(h.db, id)

function deferred<T = void>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

/** Waits for `p`, failing with `what` if it takes longer than `ms`. */
async function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No ${what} in ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([p, late])
  } finally {
    clearTimeout(timer)
  }
}

function steps(buildId: string) {
  return h.db
    .select()
    .from(buildStep)
    .where(eq(buildStep.buildId, buildId))
    .orderBy(asc(buildStep.seq))
    .all()
}

function activity(buildId: string) {
  return h.db
    .select({ kind: buildActivity.kind, message: buildActivity.message })
    .from(buildActivity)
    .where(eq(buildActivity.buildId, buildId))
    .orderBy(asc(buildActivity.id))
    .all()
}

/** Everything a refused action must leave as it was. */
function written(buildId: string) {
  return {
    build: h.db.select().from(build).where(eq(build.id, buildId)).get(),
    steps: steps(buildId),
    activity: activity(buildId),
    notices: h.db.select().from(buildNotice).all(),
  }
}

/**
 * Each committed model step's call was made exactly once: the fixture
 * model's calls for the build, counted per step name, equal its model steps
 * (SC-002).
 */
function expectEachCallOnce(buildId: string) {
  const count = (names: string[]) =>
    names.reduce<Record<string, number>>(
      (m, n) => ({ ...m, [n]: (m[n] ?? 0) + 1 }),
      {}
    )
  const model = steps(buildId).filter((s) => s.kind === "model")
  expect(model.every((s) => s.status === "committed" && s.tries === 1)).toBe(
    true
  )
  expect(
    count(h.calls.filter((c) => c.buildId === buildId).map((c) => c.task))
  ).toEqual(count(model.map((s) => s.name)))
}

/** The build that made each fixture call, with repeats collapsed. */
function runOrder(ids: string[]): string[] {
  return h.calls
    .map((c) => c.buildId)
    .filter((id) => ids.includes(id))
    .filter((id, i, all) => i === 0 || all[i - 1] !== id)
}

const providerError = (kind: ConstructorParameters<typeof ProviderError>[0]) =>
  new ProviderError(kind, emptyDiagnostics())

function course(courseId: string): LoadedCourse {
  const entry = readBuiltManifest(h.roots.built).find((e) => e.id === courseId)
  return loadCourseDir(
    join(h.roots.built, "courses", courseId),
    entry!,
    h.roots.built,
    "built"
  )
}

function actions(): ActionDeps {
  return {
    db: h.db,
    connection: {
      status: () => ({
        state: "connected",
        active: { id: "r1", usageLimited: h.conn.blocked.has("r1") },
      }),
      clearUsageLimit: (id) => {
        if (h.conn.blocked.get(id) === "usage_limit") h.conn.blocked.delete(id)
      },
    },
    runner: {
      poke: () => h.runner.poke(),
      approveRepeat: (id) => h.runner.approveRepeat(id),
      wakeRetry: (id) => h.runner.wakeRetry(id),
      cancel: (id) => h.runner.cancel(id),
      replace: (id, create) => h.runner.replace(id, create),
      carryWorkspace: () => false,
      dropWorkspace: () => {},
    },
    catalog: () => ({
      published: readBuiltManifest(h.roots.built),
      notBuilt: [],
    }),
    now: () => ++h.clock.t,
    course: (id) => course(id),
  }
}

const pause = (id: string) => pauseBuild(actions(), id)
const resume = (id: string) => continueBuild(actions(), id)

/**
 * Starts `buildId` and runs it until its `n`th fixture call (counted over
 * every build), which is held open. Returns the call's signal, a release
 * that ends the call (or fails it with `error`) and the running tick.
 */
async function holdCall(buildId: string, n: number) {
  const entered = deferred<AbortSignal | undefined>()
  const gate = deferred<unknown>()
  h.hook.fn = async (k, _task, id, signal) => {
    if (id !== buildId || k !== n) return
    entered.resolve(signal)
    const error = await gate.promise
    if (error) throw error
  }
  expect(await h.runner.tick()).toBe(true) // start
  expect(state(buildId).state).toBe("building")
  const tick = h.runner.tick()
  const signal = await within(entered.promise, 5000, "held call")
  return {
    signal,
    tick,
    release: async (error?: unknown) => {
      gate.resolve(error)
      await tick
    },
  }
}

describe("a pause requested mid-call (D31)", () => {
  it("leaves the build Building until the call ends, then commits the step, starts no new step and pauses as learner", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    const before = steps(a.buildId)
    expect(before.at(-1)).toMatchObject({
      name: "find sources",
      status: "running",
    })

    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(state(a.buildId)).toMatchObject({
      state: "building",
      pauseRequestedAt: expect.any(Number),
    })

    await held.release()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      pauseRequestedAt: null,
    })
    const after = steps(a.buildId)
    // The held step committed; no new `build_step` row was started.
    expect(after.map((s) => s.seq)).toEqual(before.map((s) => s.seq))
    expect(after.at(-1)).toMatchObject({
      name: "find sources",
      status: "committed",
    })
    expect(h.calls).toHaveLength(3)
    // A learner's pause raises no shell notice (D17).
    expect(h.db.select().from(buildNotice).all()).toEqual([])
    expect(held.signal?.aborted).toBe(false)

    // Continue finishes it, each committed step run once (SC-002).
    expect(resume(a.buildId)).toEqual({ ok: true })
    expect(state(a.buildId).state).toBe("queued")
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    expectEachCallOnce(a.buildId)
    expect(activity(a.buildId).map((x) => x.message)).toEqual(
      expect.arrayContaining([
        "Pause requested",
        "Paused by the learner",
        "Continued by the learner",
      ])
    )
  }, 60_000)

  it("does the same with a Research source fetch held open", async () => {
    const entered = deferred()
    const gate = deferred()
    const fetched: string[] = []
    h.close()
    h = createHarness({
      fetchPage: async (url) => {
        fetched.push(url)
        if (fetched.length === 1) {
          entered.resolve()
          await gate.promise
        }
        return fixturePage(url)
      },
    })
    const a = h.submit("leap-years")
    expect(await h.runner.tick()).toBe(true)
    const tick = h.runner.tick()
    await within(entered.promise, 5000, "held fetch")
    const before = steps(a.buildId)
    expect(before.at(-1)).toMatchObject({
      name: "fetch source",
      status: "running",
    })
    const calls = h.calls.length

    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(state(a.buildId).state).toBe("building")
    gate.resolve()
    await tick

    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    const after = steps(a.buildId)
    expect(after.map((s) => s.seq)).toEqual(before.map((s) => s.seq))
    expect(after.at(-1)).toMatchObject({
      name: "fetch source",
      status: "committed",
    })
    // Its notes, the next call, did not start.
    expect(h.calls).toHaveLength(calls)

    expect(resume(a.buildId)).toEqual({ ok: true })
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    expectEachCallOnce(a.buildId)
    // Each source was fetched once.
    expect(new Set(fetched).size).toBe(fetched.length)
    expect(
      steps(a.buildId).filter((s) => s.name === "fetch source")
    ).toHaveLength(fetched.length)
  }, 60_000)

  it("pauses with no retry step when the held call fails temporarily", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    const before = steps(a.buildId)
    expect(pause(a.buildId)).toEqual({ ok: true })
    await held.release(providerError("temporary"))

    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(activity(a.buildId).filter((x) => x.kind === "retry")).toEqual([])
    // The failed step is not repeated, and nothing else started.
    expect(steps(a.buildId)).toEqual(before)
    expect(h.calls).toHaveLength(3)
  })

  it("pauses with no retry when the held call is refused web search", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    const before = steps(a.buildId)
    expect(pause(a.buildId)).toEqual({ ok: true })
    await held.release(
      new ProviderError("unsupported", {
        ...emptyDiagnostics(),
        param: "tools[0].web_search",
      })
    )
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(activity(a.buildId).map((x) => x.message)).not.toContain(
      "Retrying without web search, which this account does not offer"
    )
    expect(steps(a.buildId)).toEqual(before)
    expect(h.calls).toHaveLength(3)
  })

  it("pauses as usage_limit when the held call hits a usage limit", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    expect(pause(a.buildId)).toEqual({ ok: true })
    await held.release(providerError("usage_limit"))
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
      pauseRequestedAt: null,
    })
    expect(h.calls).toHaveLength(3)
  })

  it("cancels a Pausing build as it cancels a Building one", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(await h.runner.cancel(a.buildId)).toEqual({ cancelled: true })
    await held.release()
    expect(state(a.buildId)).toMatchObject({
      state: "cancelled",
      pauseRequestedAt: null,
    })
    expect(held.signal?.aborted).toBe(true)
    expect(existsSync(join(h.workspaces, a.buildId))).toBe(false)
    expect(h.db.select().from(buildNotice).all()).toEqual([])
    const r = readRequests(h.db).find((x) => x.id === a.requestId)!
    expect(requestStatus(r, [], [], readRequestBuilds(h.db)).status).toBe(
      "not_started"
    )
  })

  it("pauses a build whose pause was requested before a restart, before it runs", async () => {
    const a = h.submit("leap-years")
    expect(await h.runner.tick()).toBe(true) // start
    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(state(a.buildId).state).toBe("building")
    // The account hit a limit meanwhile: the learner's pause lands first,
    // before the runner looks at the account (D31).
    h.conn.blocked.set("r1", "usage_limit")
    const runner = h.restart()
    runner.recover()
    expect(await runner.tick()).toBe(true)
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(h.calls).toEqual([])
    expect(steps(a.buildId)).toEqual([])
  })
})

describe("the wait before a retry (D31)", () => {
  it("ends within 1 s when a pause is requested, with no call aborted", async () => {
    const waiting = deferred()
    h.close()
    h = createHarness({
      // A long wait, as after a few failures: only a wake ends it early.
      sleep: (_ms, signal) => {
        waiting.resolve()
        return defaultSleep(30_000, signal)
      },
    })
    const a = h.submit("leap-years")
    const signals: (AbortSignal | undefined)[] = []
    h.hook.fn = (n, _task, _id, signal) => {
      signals.push(signal)
      if (n === 3) throw providerError("temporary")
    }
    expect(await h.runner.tick()).toBe(true)
    const tick = h.runner.tick()
    await within(waiting.promise, 5000, "retry wait")
    expect(activity(a.buildId).filter((x) => x.kind === "retry")).toHaveLength(
      1
    )

    const t0 = performance.now()
    expect(pause(a.buildId)).toEqual({ ok: true })
    await within(tick, 1000, "pause during the retry wait")
    const elapsed = performance.now() - t0
    expect(elapsed).toBeLessThan(1000)
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    // No call was aborted, and the failed one was not sent again.
    expect(signals.every((s) => s && !s.aborted)).toBe(true)
    expect(h.calls).toHaveLength(3)
  })
})

describe("a pause requested during an outage (D31)", () => {
  it("pauses as learner, not interrupted, when the outage window has run out meanwhile", async () => {
    h.close()
    h = createHarness({ sleep: async () => {} })
    const a = h.submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 3) throw providerError("temporary")
      if (n === 4) {
        expect(pause(a.buildId)).toEqual({ ok: true })
        h.clock.t += BRIEF_OUTAGE_MS + 1
        throw providerError("temporary")
      }
    }
    expect(await h.runner.tick()).toBe(true)
    await within(h.runner.tick(), 5000, "the build to stop")
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(activity(a.buildId).map((x) => x.message)).not.toContain(
      "ChatGPT has been unavailable for more than 2 minutes"
    )
    expect(h.calls).toHaveLength(4)
  })
})

describe("the queue around a learner's pause (D32, D33)", () => {
  it("starts another request's build within 5 s of the pause, which then makes its next call", async () => {
    const a = h.submit("leap-years")
    const b = h.submit("how-encryption-works")
    const entered = deferred()
    const gate = deferred()
    const bCalled = deferred()
    h.hook.fn = async (n, _task, id) => {
      if (id === a.buildId && n === 3) {
        entered.resolve()
        await gate.promise
      }
      if (id === b.buildId) {
        expect(state(a.buildId).state).toBe("paused")
        bCalled.resolve()
      }
    }
    h.runner.start()
    await within(entered.promise, 5000, "held call")
    expect(pause(a.buildId)).toEqual({ ok: true })
    const t0 = performance.now()
    gate.resolve()
    await within(bCalled.promise, 5000, "call by the build behind")
    expect(performance.now() - t0).toBeLessThan(5000)
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(state(b.buildId).state).toBe("building")
  }, 30_000)

  it("pauses a Queued build at once: it leaves the queue and starts no call", async () => {
    const a = h.submit("leap-years")
    const b = h.submit("how-encryption-works")
    expect(pause(b.buildId)).toEqual({ ok: true })
    expect(state(b.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(state(a.buildId).state).toBe("paused")
    expect(await h.runner.tick()).toBe(false)
    expect(h.calls).toEqual([])
    expect(steps(a.buildId)).toEqual([])
    expect(steps(b.buildId)).toEqual([])
  })

  it("runs builds continued one after the other in that order", async () => {
    const x = h.submit("leap-years")
    const y = h.submit("how-encryption-works")
    expect(pause(x.buildId)).toEqual({ ok: true })
    expect(pause(y.buildId)).toEqual({ ok: true })
    expect(resume(y.buildId)).toEqual({ ok: true })
    expect(resume(x.buildId)).toEqual({ ok: true })
    const order = (id: string) =>
      h.db.select().from(build).where(eq(build.id, id)).get()!.queueOrder!
    expect(order(x.buildId)).toBeGreaterThan(order(y.buildId))
    await h.drain()
    expect(runOrder([x.buildId, y.buildId])).toEqual([y.buildId, x.buildId])
    expect(state(x.buildId).state).toBe("done")
    expect(state(y.buildId).state).toBe("done")
  }, 60_000)

  it("keeps a usage-limited build at the front, holding the queue, and Continue runs it before the one behind", async () => {
    h.conn.blocked.set("r1", "usage_limit")
    const a = h.submit("leap-years")
    const b = h.submit("how-encryption-works")
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
    })
    // A build paused by Plato at the front still holds every build behind it.
    h.conn.blocked.delete("r1")
    expect(await h.runner.tick()).toBe(false)
    expect(state(b.buildId).state).toBe("queued")
    expect(h.calls).toEqual([])

    h.conn.blocked.set("r1", "usage_limit")
    const order = h.db
      .select()
      .from(build)
      .where(eq(build.id, a.buildId))
      .get()!.queueOrder
    expect(resume(a.buildId)).toEqual({ ok: true })
    // Resumed in place, keeping its order (FR-011).
    expect(
      h.db.select().from(build).where(eq(build.id, a.buildId)).get()
    ).toMatchObject({ state: "building", queueOrder: order })
    h.hook.fn = (_n, _task, id) => {
      if (id === a.buildId) expect(state(b.buildId).state).toBe("queued")
    }
    await h.drain()
    expect(runOrder([a.buildId, b.buildId])).toEqual([a.buildId, b.buildId])
    expect(state(a.buildId).state).toBe("done")
  }, 60_000)

  describe("with a later part of the same request", () => {
    /**
     * An outline course with Lesson 1 built, then A (Lesson 2) and A2
     * (Lesson 3) of its request queued, and B, another request, behind them.
     */
    async function partsQueued() {
      const r = h.submit("how-encryption-works")
      h.db
        .update(build)
        .set({ targetKind: "outline" })
        .where(eq(build.id, r.buildId))
        .run()
      await h.drain()
      const { courseId } = state(r.buildId)
      const c = course(courseId!)
      const lessons = c.course.modules.flatMap((m) => m.lessons)
      const queue = (lessonId: string) =>
        enqueuePartBuild(
          h.db,
          {
            course: c,
            kind: "lesson",
            targetId: lessonId,
            registrationId: "r1",
          },
          ++h.clock.t
        )
      const a = queue(lessons[1])
      const a2 = queue(lessons[2])
      const b = h.submit("leap-years").buildId
      h.calls.length = 0
      return { a, a2, b }
    }

    it("stays Queued while the paused build waits, and runs once it is cancelled", async () => {
      const { a, a2, b } = await partsQueued()
      expect(pause(a)).toEqual({ ok: true })
      await h.drain()
      expect(state(b).state).toBe("done")
      expect(state(a)).toMatchObject({
        state: "paused",
        pauseReason: "learner",
      })
      expect(state(a2).state).toBe("queued")
      expect(h.calls.filter((c) => c.buildId === a2)).toEqual([])

      expect(await h.runner.cancel(a)).toEqual({ cancelled: true })
      await h.drain()
      expect(state(a2).state).toBe("done")
    }, 120_000)

    it("runs B, then A, then A2 after Continue on A, and nothing waits forever", async () => {
      const { a, a2, b } = await partsQueued()
      expect(pause(a)).toEqual({ ok: true })
      expect(resume(a)).toEqual({ ok: true })
      await h.drain()
      expect(runOrder([a, a2, b])).toEqual([b, a, a2])
      for (const id of [a, a2, b]) expect(state(id).state).toBe("done")
    }, 120_000)

    it("numbers a part its paused earlier part holds back after the builds that can start", async () => {
      const { a, a2, b } = await partsQueued()
      expect(pause(a)).toEqual({ ok: true })
      const shown = activeBuilds(h.db, h.clock.t)
      expect(shown.map((x) => [x.id, x.queuePosition])).toEqual([
        [b, 1],
        [a2, 2],
        [a, null],
      ])
    }, 120_000)

    it("is not held back by an earlier operator build of its request", async () => {
      const { a } = await partsQueued()
      const { requestId } = h.db
        .select({ requestId: build.requestId })
        .from(build)
        .where(eq(build.id, a))
        .get()!
      h.db.$client
        .prepare(
          `INSERT INTO build (id, seq, request_id, origin, state, stage, pause_reason,
             target_kind, target_id, created_at, updated_at)
           VALUES ('op', 0, ?, 'operator', 'paused', 'write', 'interrupted', 'lesson', 'l-op', 1, 1)`
        )
        .run(requestId)
      expect(frontOfQueue(h.db)?.id).toBe(a)
    }, 120_000)

    it("keeps a build Plato paused at the front when an earlier part ahead of it ends", async () => {
      const { a, a2, b } = await partsQueued()
      expect(pause(a)).toEqual({ ok: true })
      applyEvent(h.db, b, { type: "pause", reason: "interrupted" }, ++h.clock.t)
      expect(await h.runner.cancel(a)).toEqual({ cancelled: true })
      // A2 is no longer held back by A, but B still holds the queue.
      expect(await h.runner.tick()).toBe(false)
      expect(state(a2).state).toBe("queued")
      expect(resume(b)).toEqual({ ok: true })
      await h.drain()
      expect(runOrder([a2, b])).toEqual([b, a2])
      for (const id of [a2, b]) expect(state(id).state).toBe("done")
    }, 120_000)
  })
})

describe("a pause before an approved repeat (D31)", () => {
  it("keeps the approval to repeat an interrupted step for the next Continue", async () => {
    const a = h.submit("leap-years")
    let outlines = 0
    h.hook.fn = (_n, task) => {
      if (task === "outline the course" && ++outlines <= 2) {
        void h.runner.stop()
        throw providerError("aborted")
      }
    }
    await h.drain()
    h.restart()
    await h.drain()
    h.restart()
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "interrupted",
    })
    // Continue approves the repeat; a pause lands before it is used.
    expect(resume(a.buildId)).toEqual({ ok: true })
    const run = StepStore.prototype.run
    const spy = vi
      .spyOn(StepStore.prototype, "run")
      .mockImplementationOnce(function (this: StepStore, ...args) {
        h.db
          .update(build)
          .set({ pauseRequestedAt: h.clock.t })
          .where(eq(build.id, a.buildId))
          .run()
        return run.apply(this, args as Parameters<typeof run>)
      })
    await h.drain()
    spy.mockRestore()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
    })
    expect(resume(a.buildId)).toEqual({ ok: true })
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    expect(outlines).toBe(3)
  }, 60_000)
})

describe("the queue as the build views show it (D33)", () => {
  it("lists the build Plato paused first, then the queued ones, and the learner's last with no position", async () => {
    const a = h.submit("leap-years")
    const x = h.submit("how-encryption-works")
    const q = h.submit("leap-years")
    expect(pause(a.buildId)).toEqual({ ok: true })
    applyEvent(
      h.db,
      x.buildId,
      { type: "pause", reason: "usage_limit" },
      ++h.clock.t
    )
    const shown = activeBuilds(h.db, h.clock.t)
    expect(shown.map((y) => [y.id, y.queuePosition])).toEqual([
      [x.buildId, 1],
      [q.buildId, 2],
      [a.buildId, null],
    ])
  })
})

describe("refused pauses (D34)", () => {
  it("refuses a Paused build, writing nothing", async () => {
    const a = h.submit("leap-years")
    expect(pause(a.buildId)).toEqual({ ok: true })
    const before = written(a.buildId)
    expect(pause(a.buildId)).toEqual({ ok: false, reason: "not_pausable" })
    expect(written(a.buildId)).toEqual(before)

    // Paused by Plato too.
    const b = h.submit("how-encryption-works")
    applyEvent(h.db, b.buildId, { type: "pause", reason: "usage_limit" }, 1)
    const plato = written(b.buildId)
    expect(pause(b.buildId)).toEqual({ ok: false, reason: "not_pausable" })
    expect(written(b.buildId)).toEqual(plato)
  })

  it("refuses an ended build, such as one that published, writing nothing", async () => {
    const a = h.submit("leap-years")
    const c = h.submit("how-encryption-works")
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    await h.runner.cancel(c.buildId)
    for (const id of [a.buildId, c.buildId]) {
      const before = written(id)
      expect(pause(id)).toEqual({ ok: false, reason: "not_pausable" })
      expect(written(id)).toEqual(before)
    }
    expect(pause("no-such-build")).toEqual({
      ok: false,
      reason: "not_pausable",
    })
  }, 60_000)
})

describe("a pause around Publish (D31)", () => {
  /** Calls `fn` once, while the step that writes `path` runs. */
  function during(path: string, fn: () => void) {
    let done = false
    const write = Workspace.prototype.write
    vi.spyOn(Workspace.prototype, "write").mockImplementation(function (
      this: Workspace,
      p: string,
      content: string
    ) {
      if (p === path && !done) {
        done = true
        fn()
      }
      return write.call(this, p, content)
    })
  }

  const published = (requestId: string) =>
    readBuiltManifest(h.roots.built).some((e) => e.requestId === requestId)

  it("pauses at Publish before publishing when asked during the last step before it, and Continue verifies and publishes", async () => {
    const a = h.submit("leap-years")
    // Written by Check's last gate, as it passes (step "check checks").
    during(CHECKED_PATH, () => expect(pause(a.buildId)).toEqual({ ok: true }))
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      stage: "publish",
    })
    expect(steps(a.buildId).filter((s) => s.stage === "publish")).toEqual([])
    expect(published(a.requestId)).toBe(false)

    expect(resume(a.buildId)).toEqual({ ok: true })
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    expect(published(a.requestId)).toBe(true)
    expect(
      steps(a.buildId)
        .filter((s) => s.stage === "publish")
        .map((s) => s.name)
    ).toEqual(["verify the checked course", "publish the course"])
    expectEachCallOnce(a.buildId)
  }, 60_000)

  it("pauses in Check, before its display check, when asked during the last model call", async () => {
    const a = h.submit("leap-years")
    h.hook.fn = (_n, task, id) => {
      if (id === a.buildId && task === "review the course")
        expect(pause(a.buildId)).toEqual({ ok: true })
    }
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      stage: "check",
    })
    expect(steps(a.buildId).at(-1)).toMatchObject({
      name: "review the course",
      status: "committed",
    })
    expect(published(a.requestId)).toBe(false)

    h.hook.fn = null
    expect(resume(a.buildId)).toEqual({ ok: true })
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    expect(published(a.requestId)).toBe(true)
    expectEachCallOnce(a.buildId)
  }, 60_000)

  it("pauses before publishing when asked during the verify step, and Continue publishes", async () => {
    const a = h.submit("leap-years")
    during("gates/publish-1.json", () =>
      expect(pause(a.buildId)).toEqual({ ok: true })
    )
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      stage: "publish",
    })
    expect(
      steps(a.buildId)
        .filter((s) => s.stage === "publish")
        .map((s) => [s.name, s.status])
    ).toEqual([["verify the checked course", "committed"]])
    expect(published(a.requestId)).toBe(false)

    expect(resume(a.buildId)).toEqual({ ok: true })
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    expect(published(a.requestId)).toBe(true)
    expectEachCallOnce(a.buildId)
  }, 60_000)

  it("does not stop a publication already started: the build ends Done, and a later pause is refused", async () => {
    let asked: ReturnType<typeof pause> | null = null
    h.restart({
      publisher: (deps) => {
        const real = appPublisher(deps)
        return async (c) => {
          asked = pause(deps.buildId)
          return real(c)
        }
      },
    })
    const a = h.submit("leap-years")
    await h.drain()
    expect(asked).toEqual({ ok: true })
    expect(state(a.buildId)).toMatchObject({
      state: "done",
      pauseRequestedAt: null,
    })
    expect(published(a.requestId)).toBe(true)
    const before = written(a.buildId)
    expect(pause(a.buildId)).toEqual({ ok: false, reason: "not_pausable" })
    expect(written(a.buildId)).toEqual(before)
  }, 60_000)
})

describe("what the build page and sidebar read of a pause (v1.4 T006)", () => {
  it("reads Pausing with the running call while the call runs, then neither once paused", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    const detail = () => buildDetail(h.db, a.buildId, h.clock.t)!
    expect(detail()).toMatchObject({
      pausing: false,
      runningStep: { kind: "model", name: "find sources" },
    })
    const version = buildsVersion(h.db, h.clock.t)

    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(detail()).toMatchObject({
      state: "building",
      pausing: true,
      runningStep: { kind: "model", name: "find sources" },
    })
    expect(activeBuilds(h.db, h.clock.t)[0]).toMatchObject({
      id: a.buildId,
      pausing: true,
    })
    // The stream re-reads, so the sidebar's line follows.
    expect(buildsVersion(h.db, h.clock.t)).not.toBe(version)

    await held.release()
    expect(detail()).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      pausing: false,
      runningStep: null,
    })
  })

  it("changes the stream's version when a new step starts, with no activity line", () => {
    const a = h.submit("leap-years")
    const step = (seq: number) =>
      h.db
        .insert(buildStep)
        .values({
          buildId: a.buildId,
          seq,
          stage: "key_questions",
          attempt: 1,
          kind: "model",
          name: "draft key questions",
          startedAt: h.clock.t,
        })
        .run()
    // Only a Building build's steps are read: a queued one's change nothing.
    const queued = buildsVersion(h.db, h.clock.t)
    step(98)
    expect(buildsVersion(h.db, h.clock.t)).toBe(queued)
    h.db
      .update(build)
      .set({ state: "building" })
      .where(eq(build.id, a.buildId))
      .run()
    const before = buildsVersion(h.db, h.clock.t)
    h.db
      .insert(buildStep)
      .values({
        buildId: a.buildId,
        seq: 99,
        stage: "key_questions",
        attempt: 1,
        kind: "model",
        name: "draft key questions",
        startedAt: h.clock.t,
      })
      .run()
    const started = buildsVersion(h.db, h.clock.t)
    expect(started).not.toBe(before)
    // Committing it, with no activity line either, changes it again.
    h.db
      .update(buildStep)
      .set({ status: "committed", committedAt: h.clock.t })
      .where(and(eq(buildStep.buildId, a.buildId), eq(buildStep.seq, 99)))
      .run()
    expect(buildsVersion(h.db, h.clock.t)).not.toBe(started)
  })

  it("names no call left uncommitted by an earlier attempt of the stage", async () => {
    const a = h.submit("leap-years")
    const held = await holdCall(a.buildId, 3)
    const detail = () => buildDetail(h.db, a.buildId, h.clock.t)!
    const stage = detail().stage
    expect(detail().runningStep).toMatchObject({ name: "find sources" })
    // The stage moves to its next attempt; the held step stays Running, as a
    // failed step of an earlier attempt does.
    const bump = (by: number) =>
      h.db
        .update(buildStage)
        .set({ attempts: sql`${buildStage.attempts} + ${by}` })
        .where(
          and(eq(buildStage.buildId, a.buildId), eq(buildStage.stage, stage))
        )
        .run()
    bump(1)
    expect(detail().runningStep).toBeNull()
    expect(pause(a.buildId)).toEqual({ ok: true })
    expect(detail()).toMatchObject({ pausing: true, runningStep: null })
    bump(-1)
    await held.release()
  })
})
