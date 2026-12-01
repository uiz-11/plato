import { describe, expect, it } from "vitest"

import {
  initialSnapshot,
  progressAt,
  transition,
  TransitionError,
  type BuildEvent,
  type BuildSnapshot,
} from "./machine"

const run = (events: BuildEvent[], from = initialSnapshot()): BuildSnapshot =>
  events.reduce((b, e) => transition(b, e).next, from)

const pass = { type: "gate_passed" } as const
const fail = { type: "gate_failed", reason: "Too broad" } as const

describe("build machine", () => {
  it("runs the six stages in order to Done", () => {
    let b = run([{ type: "start" }])
    expect(b.state).toBe("building")
    expect(b.stages.key_questions).toMatchObject({
      status: "running",
      attempts: 1,
    })
    b = run([pass, pass, pass, pass, pass], b)
    expect(b.stage).toBe("publish")
    expect(b.stages.check.status).toBe("passed")
    expect(() => transition(b, pass)).toThrow(TransitionError) // needs a course
    b = run([{ type: "gate_passed", courseId: "tides-7f3k" }], b)
    expect(b).toMatchObject({
      state: "done",
      courseId: "tides-7f3k",
      progress: 1000,
    })
  })

  it("records a publication recovery found committed, even while paused", () => {
    const published = { type: "published", courseId: "tides-7f3k" } as const
    expect(() => transition(run([{ type: "start" }]), published)).toThrow(
      TransitionError
    ) // not at Publish
    const atPublish = run([{ type: "start" }, pass, pass, pass, pass, pass])
    const paused = run(
      [{ type: "pause", reason: "different_account" }],
      atPublish
    )
    for (const from of [atPublish, paused])
      expect(transition(from, published).next).toMatchObject({
        state: "done",
        pauseReason: null,
        courseId: "tides-7f3k",
        progress: 1000,
        stages: { publish: { status: "passed" } },
      })
  })

  it("allows three gate attempts, fixing between them (FR-018)", () => {
    let b = run([{ type: "start" }, pass, fail])
    expect(b.stages.scope).toMatchObject({ status: "fixing", attempts: 2 })
    b = run([fail], b)
    expect(b.stages.scope).toMatchObject({ status: "fixing", attempts: 3 })
    b = run([fail], b)
    expect(b).toMatchObject({ state: "not_built", notBuiltReason: "Too broad" })
    expect(b.stages.scope.status).toBe("failed")
  })

  it("only Key questions can decline", () => {
    const b = run([
      { type: "start" },
      { type: "decline", reason: "Not answerable" },
    ])
    expect(b).toMatchObject({
      state: "not_built",
      notBuiltReason: "Not answerable",
    })
    expect(() =>
      transition(run([{ type: "start" }, pass]), {
        type: "decline",
        reason: "x",
      })
    ).toThrow(TransitionError)
  })

  it("never moves progress back across a retry (FR-014)", () => {
    let b = run([{ type: "start" }, pass, { type: "step", stepsInAttempt: 6 }])
    const before = b.progress
    b = run([fail, { type: "step", stepsInAttempt: 1 }], b)
    expect(b.progress).toBe(before)
    expect(progressAt(0, "publish", 1000)).toBeLessThan(1000)
  })

  it("resumes automatically only for reasons that need no Continue (FR-011)", () => {
    const access = run([
      { type: "start" },
      { type: "pause", reason: "access_lost" },
    ])
    expect(access.stages.key_questions.status).toBe("paused")
    expect(run([{ type: "resume" }], access).stages.key_questions.status).toBe(
      "running"
    )
    for (const reason of [
      "usage_limit",
      "different_account",
      "interrupted",
    ] as const) {
      const b = run([{ type: "start" }, { type: "pause", reason }])
      expect(() => transition(b, { type: "resume" })).toThrow(TransitionError)
      expect(transition(b, { type: "continue" }).next.state).toBe("building")
    }
  })

  it("keeps a reason that needs Continue when a self-clearing cause follows (FR-013)", () => {
    const b = run([
      { type: "start" },
      { type: "pause", reason: "usage_limit" },
      { type: "pause", reason: "access_lost" },
    ])
    expect(b.pauseReason).toBe("usage_limit")
    expect(
      run([{ type: "pause", reason: "different_account" }], b).pauseReason
    ).toBe("different_account")
  })

  it("pauses a queued build at the front and resumes into its first stage (FR-008)", () => {
    const b = run([{ type: "pause", reason: "access_lost" }])
    expect(b.stages.key_questions.status).toBe("waiting")
    expect(run([{ type: "resume" }], b).stages.key_questions).toMatchObject({
      status: "running",
      attempts: 1,
    })
  })

  it("cancels only active builds, and an ended build stays ended", () => {
    expect(run([{ type: "cancel" }]).state).toBe("cancelled")
    const done = run([{ type: "cancel" }])
    for (const e of [
      { type: "start" },
      { type: "cancel" },
      { type: "continue" },
    ] as const)
      expect(() => transition(done, e)).toThrow(TransitionError)
    expect(() => transition(initialSnapshot(), pass)).toThrow(TransitionError)
  })
})
