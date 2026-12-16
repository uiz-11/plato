import { describe, expect, it } from "vitest"

import {
  checkpointNumber,
  checkpointQueue,
  checkpointScore,
  checkpointStatus,
  completedCount,
  courseStatus,
  lastUsedAt,
  lessonNumber,
  lessonStatus,
  nextTarget,
  COURSE_MISSING,
  requestStatus,
  type RequestBuild,
  skippedInSession,
  targetStatus,
  type CheckpointAttempt,
  type PartBuild,
  type LessonStatus,
  type Target,
} from "./status"
import {
  done,
  M1,
  M2,
  partial,
  progress,
  row,
  skipped,
  testCourse,
} from "./test-course"

describe("lesson status", () => {
  it.each<[string, Parameters<typeof lessonStatus>[0], LessonStatus]>([
    ["no row", undefined, "not_started"],
    ["a row", { completedAt: null, skipped: false }, "in_progress"],
    ["skipped", { completedAt: null, skipped: true }, "skipped"],
    ["completed", { completedAt: 5, skipped: false }, "completed"],
    [
      "completed wins over skipped",
      { completedAt: 5, skipped: true },
      "completed",
    ],
  ])("%s → %s", (_, r, status) => {
    expect(lessonStatus(r)).toBe(status)
  })
})

describe("numbering", () => {
  const course = testCourse()
  it.each([
    ["l1", 1],
    ["l2", 2],
    ["l3", 3],
    ["l4", 4],
  ])("%s is Lesson %i across the course", (id, n) => {
    expect(lessonNumber(course, id)).toBe(n)
  })
  it("numbers checkpoints by module", () => {
    expect(checkpointNumber(course, "m1")).toBe(1)
    expect(checkpointNumber(course, "m2")).toBe(2)
  })
  it("throws on unknown ids", () => {
    expect(() => lessonNumber(course, "nope")).toThrow()
    expect(() => checkpointNumber(course, "nope")).toThrow()
  })
})

describe("checkpoint status", () => {
  it("is Locked until every lesson of its module is Completed", () => {
    expect(checkpointStatus(progress([done("l1")]), "m1")).toBe("locked")
    expect(checkpointStatus(progress([done("l1"), skipped("l2")]), "m1")).toBe(
      "locked"
    )
  })
  it("is Open once they are", () => {
    expect(checkpointStatus(progress([done("l1"), done("l2")]), "m1")).toBe(
      "open"
    )
  })
  it("is Done once every exercise has a non-retry attempt", () => {
    const p = (a: string[]) => progress([done("l1"), done("l2")], a)
    expect(checkpointStatus(p(M1.slice(0, 5)), "m1")).toBe("open")
    expect(checkpointStatus(p(M1), "m1")).toBe("done")
  })
  it("the queue is the authored order minus answered exercises", () => {
    expect(checkpointQueue({ checkpoint: M1 }, new Set(["x2", "x5"]))).toEqual([
      "x1",
      "x3",
      "x4",
      "x6",
    ])
  })
})

describe("checkpoint score", () => {
  const a = (
    exerciseId: string,
    over: Partial<CheckpointAttempt> = {}
  ): CheckpointAttempt => ({
    exerciseId,
    correct: true,
    selfMark: null,
    isRetry: false,
    answeredAt: 1,
    ...over,
  })
  it("counts first attempts that were correct, over the exercise count", () => {
    expect(
      checkpointScore({ checkpoint: M1 }, [
        a("x1"),
        a("x2", { correct: false }),
        a("x2", { correct: true, isRetry: true, answeredAt: 2 }),
        a("x3", { correct: null, selfMark: "full" }),
        a("x4", { correct: null, selfMark: "partial" }),
        a("x5", { correct: false, answeredAt: 1 }),
        a("x5", { correct: true, answeredAt: 3 }),
        a("y1"),
      ])
    ).toEqual({ right: 2, total: 6 })
  })

  it("leaves unscored (unresolved) exercises out of both counts", () => {
    expect(
      checkpointScore(
        { checkpoint: ["x1", "x2", "x3"] },
        [a("x1"), a("x2"), a("x3", { correct: false })],
        new Set(["x2"])
      )
    ).toEqual({ right: 1, total: 2 })
  })
})

describe("course status", () => {
  it("is Ready with no rows", () => {
    expect(courseStatus(progress())).toBe("ready")
  })
  it("is In progress once any lesson has a row, a skip included", () => {
    expect(courseStatus(progress([skipped("l3", { position: null })]))).toBe(
      "in_progress"
    )
  })
  it("is In progress while a checkpoint is not Done", () => {
    const all = ["l1", "l2", "l3", "l4"].map((id) => done(id))
    expect(courseStatus(progress(all, M1))).toBe("in_progress")
  })
  it("is Complete with every lesson Completed and every checkpoint Done", () => {
    const all = ["l1", "l2", "l3", "l4"].map((id) => done(id))
    expect(courseStatus(progress(all, [...M1, ...M2]))).toBe("complete")
  })
  it("counts completed lessons", () => {
    expect(completedCount(progress([done("l1"), row("l2")]))).toEqual({
      completed: 1,
      total: 4,
    })
  })
})

describe("last used", () => {
  it("is the later of the latest row update and the latest session start", () => {
    expect(lastUsedAt([{ updatedAt: 5 }, { updatedAt: 9 }], [7])).toBe(9)
    expect(lastUsedAt([{ updatedAt: 5 }], [3, 12])).toBe(12)
    expect(lastUsedAt([], [])).toBeNull()
  })
})

describe("next target", () => {
  const lesson = (lessonId: string): Target => ({ kind: "lesson", lessonId })
  it.each<[string, ReturnType<typeof progress>, Target | null]>([
    ["Ready course → Lesson 1", progress(), lesson("l1")],
    ["first Not started or In progress", progress([done("l1")]), lesson("l2")],
    [
      "an In progress lesson before a Not started one",
      progress([row("l3")]),
      lesson("l1"),
    ],
    [
      "an Open checkpoint comes first",
      progress([done("l1"), done("l2"), row("l3")]),
      { kind: "checkpoint", moduleId: "m1" },
    ],
    [
      "Skipped lessons only when nothing else is left",
      progress([skipped("l1"), done("l2"), skipped("l3"), done("l4")]),
      lesson("l1"),
    ],
    [
      "a Skipped lesson waits behind a Not started one",
      progress([skipped("l1")]),
      lesson("l2"),
    ],
    [
      "none for a Complete course",
      progress(
        ["l1", "l2", "l3", "l4"].map((id) => done(id)),
        [...M1, ...M2]
      ),
      null,
    ],
  ])("%s", (_, p, target) => {
    expect(nextTarget(p)).toEqual(target)
  })

  it("skips checkpoints for full_lesson (R9)", () => {
    const p = progress([done("l1"), done("l2")])
    expect(nextTarget(p, { lessonsOnly: true })).toEqual(lesson("l3"))
    const finished = progress(["l1", "l2", "l3", "l4"].map((id) => done(id)))
    expect(nextTarget(finished, { lessonsOnly: true })).toBeNull()
  })

  it("never re-targets a lesson skipped during the session", () => {
    const p = progress([skipped("l1", { lastSessionId: "s1" })])
    const exclude = skippedInSession(p, "s1")
    expect([...exclude]).toEqual(["l1"])
    expect(nextTarget(p, { exclude })).toEqual(lesson("l2"))
    const onlySkipped = progress(
      [
        skipped("l1", { lastSessionId: "s1" }),
        done("l2"),
        done("l3"),
        done("l4"),
      ],
      M2
    )
    expect(
      nextTarget(onlySkipped, { exclude: skippedInSession(onlySkipped, "s1") })
    ).toBeNull()
  })

  it("a skip from an earlier session is still eligible", () => {
    const p = progress([skipped("l1", { lastSessionId: "s0" })])
    expect(skippedInSession(p, "s1").size).toBe(0)
  })
})

describe("request status", () => {
  const published = [{ requestId: "r1" }, { requestId: undefined }]
  const b = (
    requestId: string,
    state: RequestBuild["state"],
    notBuiltReason: string | null = null,
    finishedAt: number | null = null
  ): RequestBuild => ({ requestId, state, notBuiltReason, finishedAt })

  it.each([
    ["r1", { status: "published" }],
    // v1's *Requested* is *Not started* (FR-009).
    ["r3", { status: "not_started" }],
  ])("with no build, %s", (id, expected) => {
    expect(requestStatus({ id }, published)).toEqual(expected)
  })

  it.each(["queued", "building", "paused"] as const)(
    "is Building with a %s build",
    (state) => {
      expect(
        requestStatus({ id: "r3" }, published, [
          b("r3", "cancelled"),
          b("r3", state),
        ])
      ).toEqual({ status: "building", build: state })
    }
  )

  it("publication outranks every build", () => {
    expect(
      requestStatus({ id: "r1" }, published, [b("r1", "building")])
    ).toEqual({ status: "published" })
  })

  it("stays visible as Not built when a Done build's course is missing", () => {
    expect(requestStatus({ id: "r3" }, [], [b("r3", "done", null, 9)])).toEqual(
      { status: "not_built", reason: COURSE_MISSING }
    )
    // A later outcome shows: a start-over that failed.
    expect(
      requestStatus(
        { id: "r3" },
        [],
        [b("r3", "done", null, 9), b("r3", "not_built", "Too broad", 20)]
      )
    ).toEqual({ status: "not_built", reason: "Too broad" })
    // Its course in the catalog makes it Published.
    expect(
      requestStatus(
        { id: "r3" },
        [{ requestId: "r3" }],
        [b("r3", "done", null, 9)]
      )
    ).toEqual({ status: "published" })
  })

  it("is Not built with the reason of a failed app build", () => {
    expect(
      requestStatus({ id: "r3" }, [], [b("r3", "not_built", "Gate", 9)])
    ).toEqual({ status: "not_built", reason: "Gate" })
  })

  it("cancelling a start-over restores the previous Not built reason", () => {
    const builds = [
      b("r3", "not_built", "Check failed", 10),
      b("r3", "cancelled", null, 20),
    ]
    expect(requestStatus({ id: "r3" }, [], builds)).toEqual({
      status: "not_built",
      reason: "Check failed",
    })
  })

  it("a cancelled first build leaves the request Not started", () => {
    expect(
      requestStatus({ id: "r3" }, [], [b("r3", "cancelled", null, 20)])
    ).toEqual({ status: "not_started" })
  })
})

// v1.2 D29: the engine sees what is built; the outline stays the shape.
describe("a partial course", () => {
  const ALL = ["l1", "l2", "l3", "l4"]
  const m1Done = [done("l1"), done("l2")]

  it("returns an unbuilt next lesson with built: false", () => {
    expect(nextTarget(partial([done("l1")], ["l1"]))).toEqual({
      kind: "lesson",
      lessonId: "l2",
      built: false,
    })
  })

  it("never passes over an unbuilt lesson for a later built one", () => {
    // l2 is not built, l3 is: l2 is still the next target.
    expect(nextTarget(partial([done("l1")], ["l1", "l3"]))).toEqual({
      kind: "lesson",
      lessonId: "l2",
      built: false,
    })
  })

  it("a built next target carries no built flag", () => {
    expect(nextTarget(partial([done("l1")], ["l1", "l2"]))).toEqual({
      kind: "lesson",
      lessonId: "l2",
    })
  })

  it("an unbuilt checkpoint makes way for the next lesson, and comes back once built", () => {
    const before = partial(m1Done, ["l1", "l2", "l3"], [])
    expect(checkpointStatus(before, "m1")).toBe("open")
    expect(nextTarget(before)).toEqual({ kind: "lesson", lessonId: "l3" })
    const after = partial(m1Done, ["l1", "l2", "l3"], ["m1"])
    expect(nextTarget(after)).toEqual({ kind: "checkpoint", moduleId: "m1" })
  })

  it("makes way for the next lesson even when that lesson is not built either", () => {
    expect(nextTarget(partial(m1Done, ["l1", "l2"]))).toEqual({
      kind: "lesson",
      lessonId: "l3",
      built: false,
    })
  })

  it("returns the unbuilt checkpoint with built: false when nothing else is left", () => {
    const rows = ALL.map((id) => done(id))
    expect(nextTarget(partial(rows, ALL, ["m2"], M2))).toEqual({
      kind: "checkpoint",
      moduleId: "m1",
      built: false,
    })
    // A skipped lesson is still left to learn, so it comes first.
    const withSkip = [...rows.slice(0, 3), skipped("l4")]
    expect(nextTarget(partial(withSkip, ALL, ["m2"], M2))).toEqual({
      kind: "lesson",
      lessonId: "l4",
    })
  })

  it("full_lesson never returns a checkpoint, built or not", () => {
    const rows = ALL.map((id) => done(id))
    expect(nextTarget(partial(rows, ALL, []), { lessonsOnly: true })).toBeNull()
  })

  it("a checkpoint with an unbuilt module lesson stays Locked", () => {
    expect(checkpointStatus(partial([done("l1")], ["l1"], ["m1"]), "m1")).toBe(
      "locked"
    )
  })

  it("an unbuilt checkpoint is never Done, though it has no exercises", () => {
    const cp = partial(m1Done, ["l1", "l2"], [])
    expect(cp.course.modules[0].checkpoint).toEqual([])
    expect(checkpointStatus(cp, "m1")).not.toBe("done")
  })

  it("is Complete only when every lesson and checkpoint is built and finished", () => {
    const rows = ALL.map((id) => done(id))
    expect(courseStatus(partial(rows, ALL, ["m1", "m2"], [...M1, ...M2]))).toBe(
      "complete"
    )
    // Checkpoint 1 is not built.
    expect(courseStatus(partial(rows, ALL, ["m2"], M2))).toBe("in_progress")
    // Lesson 4 is not built, so it was never finished.
    expect(
      courseStatus(
        partial(rows.slice(0, 3), ["l1", "l2", "l3"], ["m1", "m2"], [...M1])
      )
    ).toBe("in_progress")
  })

  it("counts progress over the outline", () => {
    expect(completedCount(partial([done("l1")], ["l1"]))).toEqual({
      completed: 1,
      total: 4,
    })
  })

  it("gives an unbuilt target the status of its newest build (D17)", () => {
    const cp = partial([done("l1")], ["l1"])
    const b = (seq: number, state: PartBuild["state"]): PartBuild => ({
      id: `b${seq}`,
      seq,
      courseId: "c",
      targetKind: "lesson",
      targetId: "l2",
      state,
      notBuiltReason: state === "not_built" ? "No sources" : null,
    })
    const l2 = { kind: "lesson", lessonId: "l2" } as const
    expect(targetStatus(cp, l2, [])).toEqual({ status: "planned" })
    expect(targetStatus(cp, l2, [b(1, "not_built"), b(2, "building")])).toEqual(
      { status: "building", buildId: "b2" }
    )
    expect(targetStatus(cp, { kind: "lesson", lessonId: "l1" }, [])).toEqual({
      status: "built",
    })
  })
})

describe("a request's failed step (v1.6 FR-010)", () => {
  const failed = (over: object) => ({
    requestId: "r",
    state: "not_built" as const,
    notBuiltReason: "raw",
    finishedAt: 1,
    origin: "app" as const,
    targetKind: "outline" as const,
    stage: "research" as const,
    failedAttempts: 3,
    ...over,
  })
  const failure = (over: object) => {
    const s = requestStatus({ id: "r" }, [], [failed(over)])
    return s.status === "not_built" ? s.failure : "not built"
  }

  it("is the step it stopped at, with Edit and Rebuild offered on an app outline build", () => {
    expect(failure({})).toEqual({
      stage: "research",
      declined: false,
      offered: true,
    })
    expect(failure({ origin: "cli" })).toMatchObject({ offered: false })
    expect(failure({ targetKind: "course" })).toMatchObject({ offered: false })
  })

  it("is declined when Key questions failed before its last try", () => {
    expect(
      failure({ stage: "key_questions", failedAttempts: 1 })
    ).toMatchObject({ declined: true })
    expect(
      failure({ stage: "key_questions", failedAttempts: 3 })
    ).toMatchObject({ declined: false })
    expect(failure({ stage: "scope", failedAttempts: 1 })).toMatchObject({
      declined: false,
    })
  })

  it("is unknown for a build read without its step", () => {
    expect(failure({ stage: undefined })).toBeUndefined()
  })
})
