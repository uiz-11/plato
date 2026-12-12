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

  describe("a learner's pause (v1.4 FR-005)", () => {
    const building = () => run([{ type: "start" }])
    const asked = () => run([{ type: "request_pause", at: 5 }], building())

    it("is a request on a Building build and nothing on any other", () => {
      expect(asked().pauseRequestedAt).toBe(5)
      expect(asked().state).toBe("building")
      for (const from of [
        initialSnapshot(), // queued
        run([{ type: "pause", reason: "usage_limit" }], building()),
        run([{ type: "cancel" }], building()),
        run([{ type: "gate_failed", reason: "x", final: true }], building()),
      ])
        expect(() =>
          transition(from, { type: "request_pause", at: 6 })
        ).toThrow(TransitionError)
    })

    it("is withdrawn only from a Pausing build, which keeps running (v1.4 D37)", () => {
      const t = transition(asked(), { type: "withdraw_pause" })
      expect(t.next).toEqual({ ...asked(), pauseRequestedAt: null })
      expect(t.activity).toBe("Continued by the learner")
      for (const from of [
        initialSnapshot(),
        building(),
        run([{ type: "pause", reason: "learner" }], asked()),
      ])
        expect(() => transition(from, { type: "withdraw_pause" })).toThrow(
          TransitionError
        )
    })

    it("keeps the first time when asked twice, with no second activity line", () => {
      const again = transition(asked(), { type: "request_pause", at: 9 })
      expect(again.next.pauseRequestedAt).toBe(5)
      expect(again.activity).toBeNull()
    })

    it("is cleared by every way out of Building, and by none within it", () => {
      expect(run([{ type: "step", stepsInAttempt: 1 }], asked())).toMatchObject(
        {
          pauseRequestedAt: 5,
        }
      )
      const out: BuildEvent[] = [
        { type: "pause", reason: "learner" },
        { type: "pause", reason: "interrupted" },
        { type: "cancel" },
        { type: "gate_failed", reason: "x", final: true },
        { type: "decline", reason: "x" },
      ]
      for (const e of out) {
        const after = run([e], asked())
        expect(after.state).not.toBe("building")
        expect(after.pauseRequestedAt).toBeNull()
      }
      const atPublish = run(
        [pass, pass, pass, pass, pass, { type: "request_pause", at: 5 }],
        building()
      )
      expect(
        run([{ type: "gate_passed", courseId: "c-1" }], atPublish)
      ).toMatchObject({ state: "done", pauseRequestedAt: null })
    })

    it("pauses as `learner`, which waits for Continue", () => {
      const paused = run([{ type: "pause", reason: "learner" }], asked())
      expect(paused).toMatchObject({
        state: "paused",
        pauseReason: "learner",
        pauseRequestedAt: null,
      })
      expect(() => transition(paused, { type: "resume" })).toThrow(
        TransitionError
      )
      // A cause that clears by itself does not mask it (FR-013).
      expect(
        transition(paused, { type: "pause", reason: "access_lost" }).next
      ).toBe(paused)
      // Continue rejoins the queue (D32); `start` resumes the stage.
      expect(transition(paused, { type: "continue" })).toMatchObject({
        next: { state: "queued", pauseReason: null },
        activity: "Continued by the learner",
      })
    })

    it("continues a learner's pause to Queued, then resumes its stage with its attempts (D32)", () => {
      const fixing = run(
        [pass, fail, { type: "request_pause", at: 5 }],
        building()
      )
      const paused = run([{ type: "pause", reason: "learner" }], fixing)
      const queued = run([{ type: "continue" }], paused)
      expect(queued).toMatchObject({ state: "queued", stage: "scope" })
      expect(queued.stages.scope.attempts).toBe(2)
      const started = run([{ type: "start" }], queued)
      expect(started.state).toBe("building")
      expect(started.stages.scope).toMatchObject({
        status: "fixing",
        attempts: 2,
      })
      // Plato's reasons still continue in place, *Building* at once.
      for (const reason of [
        "usage_limit",
        "interrupted",
        "different_account",
      ] as const)
        expect(
          run([{ type: "pause", reason }, { type: "continue" }], fixing)
        ).toMatchObject({ state: "building", pauseReason: null })
    })

    it("pauses as `learner` when a cause that clears by itself ends the requested call", () => {
      for (const reason of ["access_lost", "not_eligible"] as const) {
        const paused = run([{ type: "pause", reason }], asked())
        expect(paused).toMatchObject({
          state: "paused",
          pauseReason: "learner",
          pauseRequestedAt: null,
        })
        expect(() => transition(paused, { type: "resume" })).toThrow(
          TransitionError
        )
      }
      // A cause that needs Continue anyway keeps its own reason.
      expect(
        run([{ type: "pause", reason: "usage_limit" }], asked())
      ).toMatchObject({ state: "paused", pauseReason: "usage_limit" })
    })
  })
})
