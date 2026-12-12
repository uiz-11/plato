// Pause all and Resume all, through the runner with the fixture model
// (v1.4 T009; plan "The queue"; decisions D35–D37).

import { asc, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { applyEvent, loadBuild } from "@/lib/builder/store"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import type { Db } from "@/lib/db/client"
import { build, buildActivity, buildStep } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"

import { readBuiltManifest } from "./publication"
import {
  continueBuild,
  pauseAll,
  pauseBuild,
  resumeAll,
  type ActionDeps,
} from "./requests"

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await h.runner.stop()
  h.close()
})

const state = (id: string) => loadBuild(h.db, id)
const row = (id: string) =>
  h.db.select().from(build).where(eq(build.id, id)).get()!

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

/** Polls until `done()`, failing with `what` after `ms`. */
async function until(done: () => boolean, ms: number, what: string) {
  const t0 = performance.now()
  while (!done()) {
    if (performance.now() - t0 > ms) throw new Error(`No ${what} in ${ms} ms`)
    await new Promise((r) => setTimeout(r, 20))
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

/** Each committed model step's call was made exactly once (SC-002). */
function expectEachCallOnce(buildId: string) {
  const count = (names: string[]) =>
    names.reduce<Record<string, number>>(
      (m, n) => ({ ...m, [n]: (m[n] ?? 0) + 1 }),
      {}
    )
  const model = steps(buildId).filter((s) => s.kind === "model")
  expect(model.length).toBeGreaterThan(0)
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

/**
 * `h.db`, but `before(n)` runs before the `n`th outermost transaction an
 * action opens: another tab acting just before it (counted from 1).
 */
function withBefore(before: (n: number) => void): Db {
  let n = 0
  let depth = 0
  return new Proxy(h.db, {
    get(target, prop, receiver) {
      if (prop === "transaction")
        return (...args: Parameters<Db["transaction"]>) => {
          if (depth === 0) before(++n)
          depth++
          try {
            return target.transaction(...args)
          } finally {
            depth--
          }
        }
      return Reflect.get(target, prop, receiver)
    },
  })
}

function actions(db: Db = h.db): ActionDeps {
  return {
    db,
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
  }
}

const pause = (id: string) => pauseBuild(actions(), id)
const resume = (id: string) => continueBuild(actions(), id)

/**
 * Starts `buildId` and runs it until its `n`th fixture call (counted over
 * every build), which is held open. Returns a release that ends the call
 * (or fails it with `error`) and waits for the run to stop.
 */
async function holdCall(buildId: string, n: number) {
  const entered = deferred()
  const gate = deferred<unknown>()
  h.hook.fn = async (k, _task, id) => {
    if (id !== buildId || k !== n) return
    entered.resolve()
    const error = await gate.promise
    if (error) throw error
  }
  expect(await h.runner.tick()).toBe(true) // start
  expect(state(buildId).state).toBe("building")
  const tick = h.runner.tick()
  await within(entered.promise, 5000, "held call")
  return {
    release: async (error?: unknown) => {
      gate.resolve(error)
      await tick
      h.hook.fn = null
    },
  }
}

/**
 * Four requests created as W, X, Y, Z, with W paused and continued once so
 * the queue order is X, Y, Z, W. X runs with its third call held open, Y is
 * paused by Plato for a usage limit, and Z by the learner (T009).
 */
async function fourBuilds() {
  const [w, x, y, z] = [
    "how-encryption-works",
    "leap-years",
    "how-encryption-works",
    "leap-years",
  ].map((f) => h.submit(f as "leap-years").buildId)
  expect(pause(w)).toEqual({ ok: true })
  expect(resume(w)).toEqual({ ok: true })
  const order = [x, y, z, w].map((id) => row(id).queueOrder!)
  expect([...order].sort((a, b) => a - b)).toEqual(order)
  expect(pause(z)).toEqual({ ok: true })
  const held = await holdCall(x, 3)
  applyEvent(h.db, y, { type: "pause", reason: "usage_limit" }, ++h.clock.t)
  h.conn.blocked.set("r1", "usage_limit")
  return { w, x, y, z, held }
}

describe("Pause all and Resume all (T009)", () => {
  it("pauses every build as the learner's, then resumes them as X, Y, Z, W with each call made once", async () => {
    const { w, x, y, z, held } = await fourBuilds()
    const before = steps(x)
    expect(before.at(-1)).toMatchObject({ status: "running" })

    const paused = pauseAll(actions())
    expect(paused).toEqual({ changed: [x, y, w], skipped: [] })
    // The running one stays Building until its call ends.
    expect(state(x)).toMatchObject({
      state: "building",
      pauseRequestedAt: expect.any(Number),
    })
    // The queued one and the Plato-paused one are the learner's at once.
    for (const id of [w, y, z])
      expect(state(id)).toMatchObject({
        state: "paused",
        pauseReason: "learner",
      })

    await held.release()
    expect(state(x)).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      pauseRequestedAt: null,
    })
    // The held step committed; no new `build_step` row was started.
    const after = steps(x)
    expect(after.map((s) => s.seq)).toEqual(before.map((s) => s.seq))
    expect(after.at(-1)).toMatchObject({ status: "committed" })
    expect(h.calls).toHaveLength(3)

    // Y's limit is lifted, so nothing but the pauses keeps a build from
    // running: no fixture call starts in 60 s of the runner looking.
    h.conn.blocked.delete("r1")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const ticks = vi.spyOn(h.runner, "tick")
    h.runner.start()
    await vi.advanceTimersByTimeAsync(60_000)
    // The runner looks again every 5 s when idle: 12 times in 60 s, plus once
    // at start.
    expect(ticks.mock.calls.length).toBeGreaterThanOrEqual(12)
    for (const r of ticks.mock.results) expect(await r.value).toBe(false)
    expect(h.calls).toHaveLength(3)
    await h.runner.stop()
    vi.useRealTimers()
    ticks.mockRestore()

    // A build created afterwards runs as usual.
    const v = h.submit("leap-years").buildId
    h.restart()
    await h.drain()
    expect(state(v).state).toBe("done")
    expect(runOrder([w, x, y, z, v])).toEqual([x, v])
    for (const id of [w, x, y, z]) expect(state(id).state).toBe("paused")

    // Resume all, with the runner idle in the background. It looks again only
    // when poked, so the 5 s check measures Resume all's own poke.
    h.restart({ idleMs: 600_000 })
    const ticked = vi.spyOn(h.runner, "tick")
    h.runner.start()
    await until(() => ticked.mock.calls.length > 0, 5000, "idle runner")
    const first = deferred<string>()
    h.hook.fn = (_n, _task, id) => first.resolve(id)
    const t0 = performance.now()
    const resumed = resumeAll(actions())
    expect(resumed).toEqual({ changed: [x, y, z, w], skipped: [] })
    // They rejoin the end of the queue as X, Y, Z, W, after V.
    const order = [x, y, z, w].map((id) => row(id).queueOrder!)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(order[0]).toBeGreaterThan(row(v).queueOrder ?? 0)
    expect(await within(first.promise, 5000, "first call after resuming")).toBe(
      x
    )
    expect(performance.now() - t0).toBeLessThan(5000)

    await until(
      () => [w, x, y, z].every((id) => state(id).state === "done"),
      60_000,
      "four builds done"
    )
    expect(runOrder([w, x, y, z])).toEqual([x, y, z, w])
    // Over pause all → resume all, each step's call was made exactly once.
    for (const id of [w, x, y, z]) expectEachCallOnce(id)
  }, 120_000)

  it("skips a build cancelled in another tab just before, and still pauses the others", async () => {
    const a = h.submit("leap-years").buildId
    const b = h.submit("how-encryption-works").buildId
    const c = h.submit("leap-years").buildId
    const db = withBefore((n) => {
      // Just before Pause all reaches B, another tab cancels it.
      if (n === 2) applyEvent(h.db, b, { type: "cancel" }, ++h.clock.t)
    })
    expect(pauseAll(actions(db))).toEqual({ changed: [a, c], skipped: [b] })
    expect(state(b).state).toBe("cancelled")
    for (const id of [a, c])
      expect(state(id)).toMatchObject({
        state: "paused",
        pauseReason: "learner",
      })
    expect(await h.runner.tick()).toBe(false)
    expect(h.calls).toEqual([])
  })

  it("skips a build cancelled meanwhile on resuming, and continues the others", async () => {
    const a = h.submit("leap-years").buildId
    const b = h.submit("how-encryption-works").buildId
    const c = h.submit("leap-years").buildId
    expect(pauseAll(actions()).changed).toEqual([a, b, c])
    const db = withBefore((n) => {
      if (n === 2) applyEvent(h.db, b, { type: "cancel" }, ++h.clock.t)
    })
    expect(resumeAll(actions(db))).toEqual({ changed: [a, c], skipped: [b] })
    expect(state(b).state).toBe("cancelled")
    await h.drain()
    expect(runOrder([a, b, c])).toEqual([a, c])
    for (const id of [a, c]) expect(state(id).state).toBe("done")
  }, 60_000)

  it("pauses one with no usable connection again as access_lost, while the others go on", async () => {
    const a = h.submit("leap-years").buildId
    const b = h.submit("how-encryption-works").buildId
    const c = h.submit("leap-years").buildId
    expect(pauseAll(actions()).changed).toEqual([a, b, c])
    expect(resumeAll(actions()).changed).toEqual([a, b, c])
    // A and B run; ChatGPT access is lost by the time C reaches the front.
    for (let i = 0; i < 100 && state(b).state !== "done"; i++)
      await h.runner.tick()
    expect(state(b).state).toBe("done")
    h.conn.blocked.set("r1", "needs_reconnecting")
    await h.drain()
    for (const id of [a, b]) expect(state(id).state).toBe("done")
    expect(state(c)).toMatchObject({
      state: "paused",
      pauseReason: "access_lost",
    })
    expect(h.calls.filter((x) => x.buildId === c)).toEqual([])
  }, 60_000)

  describe("pressed while a build is still Pausing…", () => {
    it("drops the pause request: the build keeps running, its call made once and its queue place unchanged", async () => {
      const x = h.submit("leap-years").buildId
      const q = h.submit("how-encryption-works").buildId
      const held = await holdCall(x, 3)
      expect(pauseAll(actions()).changed).toEqual([x, q])
      const order = row(x).queueOrder
      expect(state(x).pauseRequestedAt).not.toBeNull()

      expect(resumeAll(actions())).toEqual({ changed: [x, q], skipped: [] })
      expect(row(x)).toMatchObject({
        state: "building",
        pauseRequestedAt: null,
        queueOrder: order,
      })
      // Q rejoins the queue behind it.
      expect(row(q).queueOrder!).toBeGreaterThan(order!)
      await held.release()
      expect(steps(x).length).toBeGreaterThan(3)
      await h.drain()
      expect(runOrder([x, q])).toEqual([x, q])
      expect(state(x).state).toBe("done")
      expect(activity(x).map((a) => a.message)).not.toContain(
        "Paused by the learner"
      )
      expectEachCallOnce(x)
    }, 60_000)

    it("handles a failure of that call by the usual rules: a temporary one is retried", async () => {
      const x = h.submit("leap-years").buildId
      const held = await holdCall(x, 3)
      expect(pauseAll(actions()).changed).toEqual([x])
      expect(resumeAll(actions()).changed).toEqual([x])
      await held.release(providerError("temporary"))
      expect(activity(x).filter((a) => a.kind === "retry")).toHaveLength(1)
      await h.drain()
      expect(state(x).state).toBe("done")
    }, 60_000)
  })

  it("continues a Plato pause of `interrupted` like its Continue, approving the repeat", async () => {
    const a = h.submit("leap-years").buildId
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
    expect(state(a)).toMatchObject({
      state: "paused",
      pauseReason: "interrupted",
    })
    const order = row(a).queueOrder
    expect(resumeAll(actions())).toEqual({ changed: [a], skipped: [] })
    // Resumed in place, as Continue does for Plato's pauses.
    expect(row(a)).toMatchObject({ state: "building", queueOrder: order })
    await h.drain()
    expect(state(a).state).toBe("done")
    expect(outlines).toBe(3)
  }, 60_000)

  it("continues a Plato pause of `different_account` like its Continue, on the active account", async () => {
    const a = h.submit("leap-years", {}, "r2").buildId
    await h.drain()
    expect(state(a)).toMatchObject({
      state: "paused",
      pauseReason: "different_account",
    })
    expect(resumeAll(actions())).toEqual({ changed: [a], skipped: [] })
    expect(row(a)).toMatchObject({ state: "building", registrationId: "r1" })
    await h.drain()
    expect(state(a).state).toBe("done")
    expectEachCallOnce(a)
  }, 60_000)

  describe("a Plato pause that Pause all made the learner's (D38)", () => {
    it("clears a usage limit still in place, so the build runs without a second Continue", async () => {
      h.conn.blocked.set("r1", "usage_limit")
      const a = h.submit("leap-years").buildId
      await h.drain()
      expect(state(a)).toMatchObject({
        state: "paused",
        pauseReason: "usage_limit",
      })
      expect(pauseAll(actions()).changed).toEqual([a])
      expect(state(a).pauseReason).toBe("learner")
      // The limit is not lifted: Resume all clears it, as Continue would.
      expect(h.conn.blocked.get("r1")).toBe("usage_limit")
      expect(resumeAll(actions())).toEqual({ changed: [a], skipped: [] })
      expect(h.conn.blocked.has("r1")).toBe(false)
      await h.drain()
      expect(state(a).state).toBe("done")
      expectEachCallOnce(a)
    }, 60_000)

    it("approves repeating an interrupted step, so the build runs without a second Continue", async () => {
      const a = h.submit("leap-years").buildId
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
      expect(state(a)).toMatchObject({
        state: "paused",
        pauseReason: "interrupted",
      })
      expect(pauseAll(actions()).changed).toEqual([a])
      const approved = vi.spyOn(h.runner, "approveRepeat")
      expect(resumeAll(actions())).toEqual({ changed: [a], skipped: [] })
      expect(approved).toHaveBeenCalledWith(a)
      expect(state(a).state).toBe("queued")
      await h.drain()
      expect(state(a).state).toBe("done")
      expect(outlines).toBe(3)
    }, 60_000)

    it("approves no repeat for a build with no interrupted step", async () => {
      const a = h.submit("leap-years").buildId
      const held = await holdCall(a, 3)
      expect(pauseAll(actions()).changed).toEqual([a])
      await held.release()
      expect(state(a).pauseReason).toBe("learner")
      const approved = vi.spyOn(h.runner, "approveRepeat")
      expect(resumeAll(actions()).changed).toEqual([a])
      expect(approved).not.toHaveBeenCalled()
    }, 60_000)

    it("moves a build on another account to the active one, so it runs without a second Continue", async () => {
      const a = h.submit("leap-years", {}, "r2").buildId
      await h.drain()
      expect(state(a)).toMatchObject({
        state: "paused",
        pauseReason: "different_account",
      })
      expect(pauseAll(actions()).changed).toEqual([a])
      expect(resumeAll(actions())).toEqual({ changed: [a], skipped: [] })
      expect(row(a)).toMatchObject({ state: "queued", registrationId: "r1" })
      await h.drain()
      expect(state(a).state).toBe("done")
      expectEachCallOnce(a)
    }, 60_000)
  })

  it("stores nothing for all: after a restart each build has the state the actions left it in", async () => {
    const x = h.submit("leap-years").buildId
    const q = h.submit("how-encryption-works").buildId
    expect(await h.runner.tick()).toBe(true) // X starts
    const snapshot = () =>
      [x, q].map((id) => {
        const r = row(id)
        return [r.state, r.pauseReason, r.pauseRequestedAt, r.queueOrder]
      })

    // After Pause all, the Pausing build pauses before it runs again, and
    // nothing else starts; a build created afterwards runs.
    expect(pauseAll(actions()).changed).toEqual([x, q])
    const paused = snapshot()
    expect(paused.map((s) => s[0])).toEqual(["building", "paused"])
    h.restart().recover()
    expect(snapshot()).toEqual(paused)
    await h.drain()
    expect(state(x)).toMatchObject({ state: "paused", pauseReason: "learner" })
    expect(snapshot()[1]).toEqual(paused[1])
    expect(h.calls).toEqual([])
    const v = h.submit("leap-years").buildId
    await h.drain()
    expect(state(v).state).toBe("done")
    expect(runOrder([x, q, v])).toEqual([v])

    // After Resume all, the builds run in the order it gave them.
    expect(resumeAll(actions()).changed).toEqual([x, q])
    const resumed = snapshot()
    expect(resumed.map((s) => s[0])).toEqual(["queued", "queued"])
    h.restart().recover()
    expect(snapshot()).toEqual(resumed)
    await h.drain()
    expect(runOrder([x, q, v])).toEqual([v, x, q])
    for (const id of [x, q]) expect(state(id).state).toBe("done")
  }, 60_000)

  it("leaves a Pausing build running after a restart once Resume all dropped its request", async () => {
    const x = h.submit("leap-years").buildId
    expect(await h.runner.tick()).toBe(true) // X starts
    pauseAll(actions())
    expect(resumeAll(actions()).changed).toEqual([x])
    h.restart().recover()
    expect(row(x)).toMatchObject({ state: "building", pauseRequestedAt: null })
    await h.drain()
    expect(state(x).state).toBe("done")
    expectEachCallOnce(x)
  }, 60_000)
})
