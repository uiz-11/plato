import { existsSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import { and, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { loadBuild } from "@/lib/builder/store"
import type { BuildStage } from "@/lib/builder/types"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import type { ConnectionState } from "@/lib/chatgpt/state"
import { readRequestBuilds, readRequests } from "@/lib/dal/load"
import { build, buildStage, buildStep, courseRequest } from "@/lib/db/schema"
import { requestStatus } from "@/lib/engine/status"
import { createHarness, type Harness } from "@/test/runner"

import { readBuiltManifest } from "./publication"
import {
  buildSavedRequest,
  cancelAppBuild,
  canRebuild,
  canStartOver,
  rebuildFromStep,
  rebuildOffered,
  continueBuild,
  pauseBuild,
  startOver,
  submitRequest,
  type ActionDeps,
} from "./requests"
import { activeBuilds } from "./view"

// The learner's build actions (tasks T008, T010; spec FR-006–FR-013, FR-022).

let h: Harness
let deps: ActionDeps
/** The connection's state as Settings shows it. */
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
        // Shaped like the real `RegistrationView`, its own `state` included.
        const active = id
          ? {
              id,
              state: connState,
              usageLimited: h.conn.blocked.get(id) === "usage_limit",
            }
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
    },
    catalog: () => ({
      published: readBuiltManifest(h.roots.built),
      notBuilt: [],
    }),
    now: () => ++h.clock.t,
  }
})
afterEach(() => h.close())

const state = (id: string) => loadBuild(h.db, id)

function statusOf(requestId: string) {
  const req = readRequests(h.db).find((r) => r.id === requestId)!
  return requestStatus(
    req,
    readBuiltManifest(h.roots.built),
    [],
    readRequestBuilds(h.db)
  )
}

const providerError = (kind: ConstructorParameters<typeof ProviderError>[0]) =>
  new ProviderError(kind, emptyDiagnostics())

/** Submits a request for a fixture course and returns its ids. */
function submit(
  fixture: Parameters<Harness["submit"]>[0],
  knobs?: Parameters<Harness["submit"]>[1]
) {
  const r = submitRequest(deps, `Teach me about ${fixture}`)
  h.adopt(r.requestId, fixture, knobs)
  return r
}

/**
 * A request whose queued build is a whole-course build, as a v1.1 build the
 * upgrade kept (v1.2 D18): new requests build their outline first (D38), so
 * only these reach Write.
 */
function submitCourse(
  fixture: Parameters<Harness["submit"]>[0],
  knobs?: Parameters<Harness["submit"]>[1]
) {
  const r = submit(fixture, knobs)
  h.db
    .update(build)
    .set({ targetKind: "course" })
    .where(eq(build.id, built(r)))
    .run()
  return r
}

function built(r: ReturnType<typeof submit>): string {
  if (!r.build.ok) throw new Error(`Not queued: ${r.build.reason}`)
  return r.build.buildId
}

describe("submitting a request (FR-007, FR-008, SC-002)", () => {
  it("queues builds in order on the active account and publishes both", async () => {
    const a = submit("leap-years")
    const b = submit("how-encryption-works")
    expect(a.build).toMatchObject({ ok: true, usageLimited: false })
    expect(pokes).toBe(2)
    const [first, second] = activeBuilds(h.db, h.clock.t)
    expect([first.id, first.queuePosition]).toEqual([built(a), 1])
    expect([second.id, second.state, second.queuePosition]).toEqual([
      built(b),
      "queued",
      2,
    ])
    expect(
      h.db
        .select()
        .from(build)
        .where(eq(build.id, built(a)))
        .get()!.registrationId
    ).toBe("r1")
    expect(statusOf(a.requestId)).toEqual({
      status: "building",
      build: "queued",
    })

    await h.drain()
    expect(state(built(a)).state).toBe("done")
    expect(state(built(b)).state).toBe("done")
    expect(statusOf(b.requestId)).toEqual({ status: "published" })
  }, 60_000)

  it.each<ConnectionState>([
    "not_connected",
    "plan_usage_off",
    "needs_reconnecting",
    "not_eligible",
  ])("saves the request as Not started while %s and says why", (s) => {
    connState = s
    if (s === "not_connected") h.conn.active = null
    const r = submitRequest(deps, "Teach me about tides and the moon")
    expect(r.build).toEqual({ ok: false, reason: "connection", state: s })
    // The learner's words are kept (FR-012).
    expect(
      h.db
        .select()
        .from(courseRequest)
        .where(eq(courseRequest.id, r.requestId))
        .get()!.text
    ).toBe("Teach me about tides and the moon")
    expect(statusOf(r.requestId)).toEqual({
      status: "not_started",
      reservedByOperator: false,
    })
    expect(activeBuilds(h.db, h.clock.t)).toEqual([])
  })

  it("queues under an observed usage limit, which pauses it at the front (Edge Cases)", async () => {
    h.conn.blocked.set("r1", "usage_limit")
    const r = submit("leap-years")
    expect(r.build).toMatchObject({ ok: true, usageLimited: true })
    await h.drain()
    expect(state(built(r))).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
    })
    expect(h.calls).toEqual([])
  })
})

describe("building a saved request (FR-007, FR-022)", () => {
  it("builds a Not started request once connected", async () => {
    h.conn.active = null
    const r = submit("leap-years")
    expect(r.build.ok).toBe(false)
    h.conn.active = "r1"
    const started = buildSavedRequest(deps, r.requestId)
    expect(started).toMatchObject({ ok: true, usageLimited: false })
    await h.drain()
    expect(statusOf(r.requestId)).toEqual({ status: "published" })
    // Published: there is nothing left to build.
    expect(buildSavedRequest(deps, r.requestId)).toEqual({
      ok: false,
      reason: "unavailable",
    })
  }, 60_000)

  it("refuses a request the operator holds", () => {
    h.conn.active = null
    const r = submit("leap-years")
    h.db
      .update(courseRequest)
      .set({ operatorReservedAt: h.clock.t })
      .where(eq(courseRequest.id, r.requestId))
      .run()
    h.conn.active = "r1"
    expect(buildSavedRequest(deps, r.requestId)).toEqual({
      ok: false,
      reason: "reserved",
    })
    expect(activeBuilds(h.db, h.clock.t)).toEqual([])
  })

  it("points at the build a request already has", () => {
    const r = submit("leap-years")
    expect(buildSavedRequest(deps, r.requestId)).toEqual({
      ok: false,
      reason: "active",
      buildId: built(r),
    })
  })

  it("explains the connection problem and builds nothing", () => {
    h.conn.active = null
    const r = submit("leap-years")
    expect(buildSavedRequest(deps, r.requestId)).toEqual({
      ok: false,
      reason: "connection",
      state: "not_connected",
    })
    expect(buildSavedRequest(deps, "no-such-request")).toEqual({
      ok: false,
      reason: "unavailable",
    })
  })
})

describe("continuing a paused build (FR-011, FR-013, SC-003)", () => {
  it("clears a usage limit on Continue and finishes the build", async () => {
    h.conn.blocked.set("r1", "usage_limit")
    const r = submit("leap-years")
    await h.drain()
    expect(continueBuild(deps, built(r))).toEqual({ ok: true })
    expect(h.conn.blocked.has("r1")).toBe(false)
    await h.drain()
    expect(state(built(r)).state).toBe("done")
  }, 60_000)

  it("pauses again at once when the limit still applies", async () => {
    const r = submit("leap-years")
    h.hook.fn = () => {
      throw providerError("usage_limit")
    }
    await h.drain()
    expect(state(built(r)).pauseReason).toBe("usage_limit")
    expect(continueBuild(deps, built(r))).toEqual({ ok: true })
    await h.drain()
    expect(state(built(r))).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
    })
    // One request per Continue, no more.
    expect(h.calls).toHaveLength(2)
  })

  it("continues on the active account after a switch", async () => {
    const r = submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 2) {
        h.conn.active = "r2"
        throw providerError("aborted")
      }
    }
    await h.drain()
    expect(state(built(r)).pauseReason).toBe("different_account")
    h.hook.fn = null
    expect(continueBuild(deps, built(r))).toEqual({ ok: true })
    expect(
      h.db
        .select()
        .from(build)
        .where(eq(build.id, built(r)))
        .get()!.registrationId
    ).toBe("r2")
    await h.drain()
    expect(state(built(r)).state).toBe("done")
  }, 60_000)

  it("does not move a different-account build onto an account that cannot run it", async () => {
    const r = submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 2) {
        h.conn.active = "r2"
        throw providerError("aborted")
      }
    }
    await h.drain()
    connState = "needs_reconnecting"
    expect(continueBuild(deps, built(r))).toEqual({
      ok: false,
      reason: "connection",
      state: "needs_reconnecting",
    })
    expect(
      h.db
        .select()
        .from(build)
        .where(eq(build.id, built(r)))
        .get()!.registrationId
    ).toBe("r1")
  })

  it("leaves lost access to resume by itself", async () => {
    const r = submit("leap-years")
    h.conn.active = null
    await h.drain()
    expect(continueBuild(deps, built(r))).toEqual({
      ok: false,
      reason: "automatic",
      pauseReason: "access_lost",
    })
    expect(state(built(r)).state).toBe("paused")
  })

  it("refuses a build that is not paused", () => {
    const r = submit("leap-years")
    expect(continueBuild(deps, built(r))).toEqual({
      ok: false,
      reason: "not_paused",
    })
  })
})

describe("cancelling (FR-010)", () => {
  it("discards a queued build and restores Not started", async () => {
    const r = submit("leap-years")
    expect(await cancelAppBuild(deps, built(r))).toEqual({ cancelled: true })
    expect(state(built(r)).state).toBe("cancelled")
    expect(statusOf(r.requestId)).toEqual({
      status: "not_started",
      reservedByOperator: false,
    })
    expect(await cancelAppBuild(deps, built(r))).toEqual({
      cancelled: false,
      reason: "ended",
    })
  })
})

describe("queue blocking (FR-008, FR-010, T010)", () => {
  it("a paused build blocks the next until it is cancelled", async () => {
    h.conn.blocked.set("r1", "usage_limit")
    const a = submit("leap-years")
    const b = submit("how-encryption-works")
    await h.drain()
    expect(state(built(a)).pauseReason).toBe("usage_limit")
    expect(state(built(b)).state).toBe("queued")

    // Cancelling a paused build restores Not started; the limit stays (FR-011).
    expect(await cancelAppBuild(deps, built(a))).toEqual({ cancelled: true })
    expect(statusOf(a.requestId)).toEqual({
      status: "not_started",
      reservedByOperator: false,
    })
    expect(h.conn.blocked.get("r1")).toBe("usage_limit")
    await h.drain()
    expect(state(built(b)).pauseReason).toBe("usage_limit")
    expect(h.calls).toEqual([])

    expect(continueBuild(deps, built(b))).toEqual({ ok: true })
    await h.drain()
    expect(state(built(b)).state).toBe("done")
    // Only b's request spent usage: its outline, then the Lesson 1 it queued.
    const ofB = new Set(
      h.db
        .select({ id: build.id })
        .from(build)
        .where(eq(build.requestId, b.requestId))
        .all()
        .map((r) => r.id)
    )
    expect(h.calls.every((c) => ofB.has(c.buildId))).toBe(true)
  }, 60_000)
})

describe("the usage limit across entry points (FR-011, FR-012, T010)", () => {
  it("survives cancellation, and every entry point reports and honours it", async () => {
    const failed = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    expect(state(built(failed)).state).toBe("not_built")
    const calls = h.calls.length

    // ChatGPT reported a limit on r1 (the connection records it).
    h.conn.blocked.set("r1", "usage_limit")
    const a = submit("how-encryption-works")
    expect(a.build).toMatchObject({ ok: true, usageLimited: true })
    await cancelAppBuild(deps, built(a))

    const saved = buildSavedRequest(deps, a.requestId)
    expect(saved).toMatchObject({ ok: true, usageLimited: true })
    if (!saved.ok) throw new Error(saved.reason)
    await h.drain()
    expect(state(saved.buildId).pauseReason).toBe("usage_limit")
    await cancelAppBuild(deps, saved.buildId)

    const again = startOver(deps, built(failed))
    expect(again).toMatchObject({ ok: true, usageLimited: true })
    if (!again.ok) throw new Error(again.reason)
    await h.drain()
    expect(state(again.buildId).pauseReason).toBe("usage_limit")
    // No entry point sent a model request past the limit.
    expect(h.calls).toHaveLength(calls)
  }, 60_000)

  it("Continue on another account's plan pauses at once if that plan is limited", async () => {
    const r = submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 2) {
        h.conn.active = "r2"
        throw providerError("aborted")
      }
    }
    await h.drain()
    h.hook.fn = null
    h.conn.blocked.set("r2", "usage_limit")
    const calls = h.calls.length
    expect(continueBuild(deps, built(r))).toEqual({ ok: true })
    await h.drain()
    expect(state(built(r))).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
    })
    expect(h.calls).toHaveLength(calls)
  })
})

describe("manual versus automatic recovery (FR-011, FR-013, T010)", () => {
  it("resumes by itself once an ineligible account becomes eligible", async () => {
    h.conn.blocked.set("r1", "not_eligible")
    const r = submit("leap-years")
    await h.drain()
    expect(state(built(r)).pauseReason).toBe("not_eligible")
    expect(continueBuild(deps, built(r))).toEqual({
      ok: false,
      reason: "automatic",
      pauseReason: "not_eligible",
    })
    h.conn.blocked.delete("r1")
    await h.drain()
    expect(state(built(r)).state).toBe("done")
  }, 60_000)

  it("resumes by itself when the original account returns after lost access", async () => {
    const r = submit("leap-years")
    h.conn.active = null
    await h.drain()
    expect(state(built(r)).pauseReason).toBe("access_lost")
    h.conn.active = "r1"
    await h.drain()
    expect(state(built(r)).state).toBe("done")
  }, 60_000)

  it("turns lost access into a switch when another account connects", async () => {
    const r = submit("leap-years")
    h.conn.active = null
    await h.drain()
    h.conn.active = "r2"
    await h.drain()
    expect(state(built(r)).pauseReason).toBe("different_account")
  })

  it.each([
    ["usage_limit", () => providerError("usage_limit")],
    ["interrupted", () => new Error("defect")],
  ] as const)(
    "keeps a %s pause through a disconnect and reconnect until Continue",
    async (reason, error) => {
      const log = { error: () => {} }
      h.restart({ log })
      const r = submit("leap-years")
      h.hook.fn = (n) => {
        if (n === 1) throw error()
      }
      await h.drain()
      expect(state(built(r)).pauseReason).toBe(reason)
      h.conn.active = null
      await h.drain()
      h.conn.active = "r2"
      await h.drain()
      h.conn.active = "r1"
      await h.drain()
      // Changing the active registration alone does not clear it (FR-013).
      expect(state(built(r))).toMatchObject({
        state: "paused",
        pauseReason: reason,
      })
      expect(h.calls).toHaveLength(1)
      expect(continueBuild(deps, built(r))).toEqual({ ok: true })
      await h.drain()
      expect(state(built(r)).state).toBe("done")
    },
    60_000
  )
})

describe("starting over (FR-010, US3 scenario 4)", () => {
  it("offers start-over after a gate fails three times, and cancelling it restores the reason", async () => {
    const r = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    const failed = state(built(r))
    expect(failed.state).toBe("not_built")
    expect(canStartOver(h.db, built(r))).toBe(true)

    const again = startOver(deps, built(r))
    if (!again.ok) throw new Error(again.reason)
    expect(
      h.db.select().from(build).where(eq(build.id, again.buildId)).get()!
        .startOverOf
    ).toBe(built(r))
    expect(statusOf(r.requestId)).toMatchObject({ status: "building" })
    // The failed build is no longer the latest outcome.
    expect(canStartOver(h.db, built(r))).toBe(false)
    // A second click follows the start-over already queued.
    expect(startOver(deps, built(r))).toEqual({
      ok: false,
      reason: "active",
      buildId: again.buildId,
    })

    await cancelAppBuild(deps, again.buildId)
    expect(statusOf(r.requestId)).toEqual({
      status: "not_built",
      reason: failed.notBuiltReason,
    })
    expect(canStartOver(h.db, built(r))).toBe(true)
  }, 60_000)

  // Issue #62: start-over began again at Key questions after Write failed.
  it("keeps the passed stages and begins at the one that failed", async () => {
    const r = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    const failed = state(built(r))
    expect([failed.state, failed.stage]).toEqual(["not_built", "write"])
    // The failed build's files stay while it may start over.
    expect(existsSync(join(h.workspaces, built(r)))).toBe(true)

    h.adopt(r.requestId, "leap-years")
    const calls = h.calls.length
    const again = startOver(deps, built(r))
    if (!again.ok) throw new Error(again.reason)
    const queued = state(again.buildId)
    expect(queued.stage).toBe("write")
    for (const s of ["key_questions", "scope", "research"] as const)
      expect(queued.stages[s]).toEqual(failed.stages[s])
    expect(queued.stages.write).toMatchObject({
      status: "waiting",
      attempts: 0,
    })
    // The draft and Write's gates did not carry over; earlier files did.
    const ws = join(h.workspaces, again.buildId)
    expect(existsSync(join(ws, "courses"))).toBe(false)
    expect(existsSync(join(ws, "gates/write-1.json"))).toBe(false)
    expect(existsSync(join(ws, "stages/sources.json"))).toBe(true)

    await h.drain()
    expect(state(again.buildId).state).toBe("done")
    // No model request for the kept stages.
    const tasks = h.calls.slice(calls).map((c) => c.task)
    expect(tasks).not.toContain("draft key questions")
    expect(tasks).not.toContain("find sources")
    expect(tasks[0]).toBe("write the course")
    // The start-over ended, so the failed build's files went.
    expect(existsSync(join(h.workspaces, built(r)))).toBe(false)
  }, 60_000)

  // Issue #62: a Check fix broke course.yaml on the last attempt.
  it("repairs a draft a fix broke without spending an attempt", async () => {
    const r = submitCourse("leap-years", {
      claimUnsupportedOnce: "leap-rule",
      breakYamlOnFix: true,
    })
    await h.drain()
    const done = state(built(r))
    expect(done.state).toBe("done")
    expect(done.stages.check.attempts).toBe(2)
    const steps = h.db
      .select({ name: buildStep.name, result: buildStep.result })
      .from(buildStep)
      .where(eq(buildStep.buildId, built(r)))
      .all()
      .map((s) => s.name)
    expect(steps).toContain("check repaired draft")
  }, 60_000)

  // Issue #62: a fix flipped an answer key back and forth across attempts.
  it("shows a fix the problems earlier attempts fixed", async () => {
    const r = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    const fixes = h.db
      .select({ attempt: buildStep.attempt, state: buildStep.state })
      .from(buildStep)
      .where(
        and(
          eq(buildStep.buildId, built(r)),
          eq(buildStep.name, "fix the course")
        )
      )
      .all()
    const input = (a: number) =>
      JSON.stringify(fixes.find((f) => f.attempt === a)!.state)
    expect(input(2)).not.toContain("earlier attempts worked on")
    expect(input(3)).toContain("Problems earlier attempts worked on")
  }, 60_000)

  // Issue #62: a problem a fix could not clear is replaced, not fixed again.
  it("replaces an exercise that one fix could not clear", async () => {
    const r = submitCourse("leap-years", {
      solveWrongTwice: "e-tropical-recall",
    })
    await h.drain()
    const b = state(built(r))
    expect(b.state).toBe("done")
    expect(b.stages.check.attempts).toBe(3)
    const fixes = h.db
      .select({ attempt: buildStep.attempt, state: buildStep.state })
      .from(buildStep)
      .where(
        and(
          eq(buildStep.buildId, built(r)),
          eq(buildStep.name, "fix the course")
        )
      )
      .all()
    const input = (a: number) =>
      JSON.stringify(fixes.find((f) => f.attempt === a)!.state)
    expect(input(2)).not.toContain("Replace exercise")
    expect(input(3)).toContain("Replace exercise e-tropical-recall")
  }, 60_000)

  it("begins at Key questions when the failed build's files are gone", async () => {
    const r = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    rmSync(join(h.workspaces, built(r)), { recursive: true })
    const again = startOver(deps, built(r))
    if (!again.ok) throw new Error(again.reason)
    expect(state(again.buildId)).toMatchObject({ stage: "key_questions" })
    expect(state(again.buildId).stages.scope.status).toBe("waiting")
  }, 60_000)

  it("keeps the failed build's files across a restart while its start-over runs", async () => {
    const r = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    const again = startOver(deps, built(r))
    if (!again.ok) throw new Error(again.reason)
    h.restart().recover()
    expect(existsSync(join(h.workspaces, built(r)))).toBe(true)
    await cancelAppBuild(deps, again.buildId)
    expect(existsSync(join(h.workspaces, again.buildId))).toBe(false)
    expect(existsSync(join(h.workspaces, built(r)))).toBe(true)
  }, 60_000)

  it("does not offer start-over after Key questions declines", async () => {
    const r = submit("leap-years", { decline: "Plato does not teach this" })
    await h.drain()
    expect(state(built(r)).state).toBe("not_built")
    expect(canStartOver(h.db, built(r))).toBe(false)
    expect(startOver(deps, built(r))).toEqual({
      ok: false,
      reason: "unavailable",
    })
  })

  it("needs a usable connection", async () => {
    const r = submitCourse("leap-years", { omitBrief: "leap-rule" })
    await h.drain()
    h.conn.active = null
    expect(startOver(deps, built(r))).toEqual({
      ok: false,
      reason: "connection",
      state: "not_connected",
    })
  }, 60_000)
})

describe("rebuilding from a step (v1.4 FR-006, T007)", () => {
  /** An outline build paused at Research by a usage limit, after its first note. */
  async function pausedAtResearch() {
    const r = submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 5) throw providerError("usage_limit")
    }
    await h.drain()
    h.hook.fn = null
    const id = built(r)
    expect(state(id)).toMatchObject({
      state: "paused",
      stage: "research",
      pauseReason: "usage_limit",
    })
    return { r, id }
  }
  /** The paused build as a failed one: Research failed for good, files kept. */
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
  const stepsOf = (buildId: string, stage: BuildStage) =>
    h.db
      .select()
      .from(buildStep)
      .where(and(eq(buildStep.buildId, buildId), eq(buildStep.stage, stage)))
      .all()

  it("rebuilds a paused build from Scope: Key questions kept, Scope onward again, the old build cancelled", async () => {
    const { r, id } = await pausedAtResearch()
    const old = state(id)
    const calls = h.calls.length
    const again = await rebuildFromStep(deps, id, "scope")
    if (!again.ok) throw new Error(again.reason)

    const fresh = state(again.buildId)
    expect([fresh.state, fresh.stage]).toEqual(["queued", "scope"])
    expect(fresh.stages.key_questions).toEqual(old.stages.key_questions)
    expect(fresh.stages.key_questions.status).toBe("passed")
    expect(fresh.stages.scope).toMatchObject({ status: "waiting", attempts: 0 })
    expect(stepsOf(again.buildId, "key_questions")).toHaveLength(0)
    expect(state(id).state).toBe("cancelled")
    expect(
      h.db.select().from(build).where(eq(build.id, again.buildId)).get()!
        .startOverOf
    ).toBe(id)

    const ws = join(h.workspaces, again.buildId)
    expect(existsSync(join(ws, "stages/key-questions.json"))).toBe(true)
    for (const gone of [
      "stages/scope.json",
      "stages/course.json",
      "stages/sources.json",
      "sources",
      "gates/scope-1.json",
      "gates/research-1.json",
    ])
      expect(existsSync(join(ws, gone)), gone).toBe(false)
    // The cancelled build's own files went.
    expect(existsSync(join(h.workspaces, id))).toBe(false)

    await h.drain()
    const tasks = h.calls.slice(calls).map((c) => c.task)
    expect(tasks).not.toContain("draft key questions")
    expect(tasks[0]).toBe("outline the course")
    expect(state(again.buildId).state).toBe("done")
    expect(statusOf(r.requestId).status).toBe("published")
  }, 60_000)

  it("rebuilds a build the learner paused at Research: it ends cancelled and the new one runs from Research", async () => {
    const r = submit("leap-years")
    let id = ""
    h.hook.fn = (n) => {
      // Asked while Research's first call runs (v1.4 D31): it pauses after.
      if (n === 5) expect(pauseBuild(deps, id)).toEqual({ ok: true })
    }
    await h.runner.tick() // start
    id = built(r)
    await h.drain()
    h.hook.fn = null
    expect(state(id)).toMatchObject({
      state: "paused",
      stage: "research",
      pauseReason: "learner",
    })
    const calls = h.calls.length
    const again = await rebuildFromStep(deps, id, "research")
    if (!again.ok) throw new Error(again.reason)
    expect(state(id).state).toBe("cancelled")
    expect(state(again.buildId)).toMatchObject({
      state: "queued",
      stage: "research",
    })
    expect(state(again.buildId).stages.scope.status).toBe("passed")
    await h.drain()
    const tasks = h.calls.slice(calls).map((c) => c.task)
    expect(tasks).not.toContain("draft key questions")
    expect(tasks).not.toContain("outline the course")
    expect(state(again.buildId).state).toBe("done")
    expect(statusOf(r.requestId).status).toBe("published")
  }, 60_000)

  it("rebuilds from Key questions with nothing kept, and from Research keeping Scope", async () => {
    const { id } = await pausedAtResearch()
    const kq = await rebuildFromStep(deps, id, "key_questions")
    if (!kq.ok) throw new Error(kq.reason)
    expect(state(kq.buildId)).toMatchObject({
      state: "queued",
      stage: "key_questions",
    })
    for (const s of ["key_questions", "scope", "research"] as const)
      expect(state(kq.buildId).stages[s]).toMatchObject({
        status: "waiting",
        attempts: 0,
      })

    // Cancelling it leaves a request with no build; start again to test Research.
    await cancelAppBuild(deps, kq.buildId)
    const { id: id2 } = await pausedAtResearch2()
    const rs = await rebuildFromStep(deps, id2, "research")
    if (!rs.ok) throw new Error(rs.reason)
    const fresh = state(rs.buildId)
    expect(fresh.stage).toBe("research")
    expect(fresh.stages.scope.status).toBe("passed")
    expect(fresh.stages.research.attempts).toBe(0)
    const ws = join(h.workspaces, rs.buildId)
    expect(existsSync(join(ws, "stages/scope.json"))).toBe(true)
    expect(existsSync(join(ws, "stages/sources.json"))).toBe(false)
  }, 60_000)

  /** A second request paused at Research, for tests that need two. */
  async function pausedAtResearch2() {
    const r = submit("leap-years")
    const base = h.calls.length
    h.hook.fn = (n) => {
      if (n === base + 5) throw providerError("usage_limit")
    }
    await h.drain()
    h.hook.fn = null
    return { r, id: built(r) }
  }

  it("rebuilds a build that is Not built at Research and keeps it for status until the new one ends", async () => {
    const { r, id } = await pausedAtResearch()
    failAtResearch(id)
    expect(state(id).state).toBe("not_built")
    const again = await rebuildFromStep(deps, id, "scope")
    if (!again.ok) throw new Error(again.reason)
    expect(state(again.buildId).stage).toBe("scope")
    // The failed build is not cancelled; it is the request's earlier outcome.
    expect(state(id).state).toBe("not_built")
    await cancelAppBuild(deps, again.buildId)
    expect(statusOf(r.requestId).status).toBe("not_built")
  }, 60_000)

  it("waits behind another request's running build", async () => {
    const { id } = await pausedAtResearch()
    const other = submit("how-encryption-works")
    const again = await rebuildFromStep(deps, id, "scope")
    if (!again.ok) throw new Error(again.reason)
    const order = activeBuilds(h.db, h.clock.t).map((b) => b.id)
    expect(order.indexOf(built(other))).toBeLessThan(
      order.indexOf(again.buildId)
    )
  }, 60_000)

  it("refuses without writing: a step that never started, Publish, a running build, a lesson build, no connection", async () => {
    const { id } = await pausedAtResearch()
    const before = h.db.select().from(build).all().length
    const snap = () => JSON.stringify(state(id))
    const was = snap()
    for (const stage of ["publish", "write", "nope"]) {
      expect(await rebuildFromStep(deps, id, stage)).toEqual({
        ok: false,
        reason: "unavailable",
      })
    }
    // Research started, so only a step that never started is refused: none here.
    h.db
      .update(buildStage)
      .set({ attempts: 0 })
      .where(and(eq(buildStage.buildId, id), eq(buildStage.stage, "scope")))
      .run()
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "unavailable",
    })
    h.db
      .update(buildStage)
      .set({ attempts: 1 })
      .where(and(eq(buildStage.buildId, id), eq(buildStage.stage, "scope")))
      .run()
    expect(await rebuildFromStep(deps, "nobody", "scope")).toEqual({
      ok: false,
      reason: "unavailable",
    })

    connState = "not_connected" as ConnectionState
    expect(await rebuildFromStep(deps, id, "scope")).toMatchObject({
      ok: false,
      reason: "connection",
    })
    connState = "connected"

    h.db
      .update(build)
      .set({ targetKind: "lesson", targetId: "l1", courseId: "c1" })
      .where(eq(build.id, id))
      .run()
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "unavailable",
    })
    h.db
      .update(build)
      .set({ targetKind: "outline", targetId: null, courseId: null })
      .where(eq(build.id, id))
      .run()

    h.db
      .update(build)
      .set({ state: "building", pauseReason: null })
      .where(eq(build.id, id))
      .run()
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "unavailable",
    })
    h.db
      .update(build)
      .set({ state: "paused", pauseReason: "usage_limit" })
      .where(eq(build.id, id))
      .run()

    expect(h.db.select().from(build).all()).toHaveLength(before)
    expect(snap()).toBe(was)
  }, 60_000)

  it("refuses a declined request, from any step, and a replaced or published one", async () => {
    const r = submit("leap-years", { decline: "Not a course" })
    await h.drain()
    expect(state(built(r)).state).toBe("not_built")
    h.adopt(r.requestId, "leap-years")
    for (const stage of ["key_questions", "scope"])
      expect(await rebuildFromStep(deps, built(r), stage)).toEqual({
        ok: false,
        reason: "unavailable",
      })
    expect(h.db.select().from(build).all()).toHaveLength(1)

    // A later build of the request replaces a failed one.
    const { id } = await pausedAtResearch()
    failAtResearch(id)
    const first = await rebuildFromStep(deps, id, "key_questions")
    if (!first.ok) throw new Error(first.reason)
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "active",
      buildId: first.buildId,
    })
    await cancelAppBuild(deps, first.buildId)
    await h.drain()
    // Cancelled, it no longer replaces the failed build.
    expect(canRebuild(h.db, id)).toBe(true)
  }, 60_000)

  it("refuses a request with a later not-built.json decision, writing nothing", async () => {
    const { r, id } = await pausedAtResearch()
    failAtResearch(id)
    const before = JSON.stringify(state(id))
    const decided = {
      requestId: r.requestId,
      reason: "Not a course",
      decidedAt: new Date(2100, 0, 1).toISOString(),
    }
    const real = deps.catalog
    deps.catalog = () => ({ ...real(), notBuilt: [decided] })
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "unavailable",
    })
    expect(h.db.select().from(build).all()).toHaveLength(1)
    expect(JSON.stringify(state(id))).toBe(before)
    expect(readdirSync(h.workspaces)).toEqual([id])
    // Without the decision the same call rebuilds.
    deps.catalog = real
    expect((await rebuildFromStep(deps, id, "scope")).ok).toBe(true)
  }, 60_000)

  it("refuses a request the operator holds, writing nothing", async () => {
    const { r, id } = await pausedAtResearch()
    failAtResearch(id)
    h.db
      .update(courseRequest)
      .set({ operatorReservedAt: h.clock.t })
      .where(eq(courseRequest.id, r.requestId))
      .run()
    const before = JSON.stringify(state(id))
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "reserved",
    })
    expect(h.db.select().from(build).all()).toHaveLength(1)
    expect(JSON.stringify(state(id))).toBe(before)
    // The copied workspace of the refused rebuild is gone again.
    expect(readdirSync(h.workspaces)).toEqual([id])
  }, 60_000)

  it("leaves the old build paused when creating the new one fails", async () => {
    const { id } = await pausedAtResearch()
    const was = JSON.stringify(state(id))
    // Another active build of the request makes the new one violate the unique index.
    const real = deps.runner.replace
    deps.runner.replace = (old: string, create: () => void) =>
      real(old, () => {
        create()
        throw new Error("create failed")
      })
    await expect(rebuildFromStep(deps, id, "scope")).rejects.toThrow(
      "create failed"
    )
    expect(JSON.stringify(state(id))).toBe(was)
    expect(h.db.select().from(build).all()).toHaveLength(1)
  }, 60_000)

  it("points a second click at the rebuild already queued", async () => {
    const { id } = await pausedAtResearch()
    const first = await rebuildFromStep(deps, id, "scope")
    if (!first.ok) throw new Error(first.reason)
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "active",
      buildId: first.buildId,
    })
    expect(h.db.select().from(build).all()).toHaveLength(2)
  }, 60_000)

  it("offers the rebuild exactly where rebuildFromStep takes it (D60)", async () => {
    const offered = (id: string) => {
      const { published, notBuilt } = deps.catalog()
      return rebuildOffered(h.db, id, notBuilt, published)
    }
    const { r, id } = await pausedAtResearch()
    expect(offered(id)).toBe(true)

    // A pre-v1.2 course build: neither offered nor taken (D27).
    h.db
      .update(build)
      .set({ targetKind: "course" })
      .where(eq(build.id, id))
      .run()
    expect(offered(id)).toBe(false)
    expect(await rebuildFromStep(deps, id, "scope")).toEqual({
      ok: false,
      reason: "unavailable",
    })
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, id))
      .run()

    // Published since.
    const real = deps.catalog
    deps.catalog = () => ({
      ...real(),
      published: [{ requestId: r.requestId }] as never,
    })
    expect(offered(id)).toBe(false)
    deps.catalog = real

    // Failed for good: offered; once rebuilt, the old build is not.
    failAtResearch(id)
    expect(offered(id)).toBe(true)
    const first = await rebuildFromStep(deps, id, "key_questions")
    if (!first.ok) throw new Error(first.reason)
    expect(offered(id)).toBe(false)
    // Queued: no step to rebuild from yet.
    expect(offered(first.buildId)).toBe(false)
    // Paused before any step ran: still none, and the action refuses.
    expect(pauseBuild(deps, first.buildId)).toEqual({ ok: true })
    expect(
      h.db.select().from(build).where(eq(build.id, first.buildId)).get()
    ).toMatchObject({ state: "paused" })
    expect(offered(first.buildId)).toBe(false)
    expect(await rebuildFromStep(deps, first.buildId, "key_questions")).toEqual(
      { ok: false, reason: "unavailable" }
    )
  }, 60_000)

  it("offers no rebuild of a declined request (D60)", async () => {
    const r = submit("leap-years", { decline: "Not a course" })
    await h.drain()
    const { published, notBuilt } = deps.catalog()
    expect(rebuildOffered(h.db, built(r), notBuilt, published)).toBe(false)
  }, 60_000)

  it("replaces only a build that is still paused", async () => {
    const r = submit("leap-years")
    let created = 0
    // Queued, not paused: nothing is cancelled and nothing is created.
    expect(await h.runner.replace(built(r), () => created++)).toEqual({
      cancelled: false,
      reason: "ended",
    })
    expect(created).toBe(0)
    expect(state(built(r)).state).toBe("queued")
  })

  it("asks Key questions once over pause, continue and rebuild from Scope", async () => {
    const r = submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 5) throw providerError("usage_limit")
    }
    await h.drain()
    h.hook.fn = null
    expect(continueBuild(deps, built(r))).toEqual({ ok: true })
    h.hook.fn = (n) => {
      if (n === 6) throw providerError("usage_limit")
    }
    await h.drain()
    h.hook.fn = null
    const again = await rebuildFromStep(deps, built(r), "scope")
    if (!again.ok) throw new Error(again.reason)
    await h.drain()
    expect(state(again.buildId).state).toBe("done")
    expect(
      h.calls.filter((c) => c.task === "draft key questions")
    ).toHaveLength(1)
  }, 60_000)
})
