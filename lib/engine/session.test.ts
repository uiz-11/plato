import { describe, expect, it } from "vitest"

import { DAILY_CAP, EST } from "./constants"
import { initialSchedule, type ScheduleRow } from "./schedule"
import {
  assembleSession,
  budgetAllows,
  chooseSessionCourse,
  initialSessionPosition,
  lessonUnitEstimate,
  nextSessionPosition,
  playerUnitKind,
  reviewCount,
  reviewQueueItem,
  sessionTarget,
  startsBudgetUnit,
  unitKey,
  wouldHoldWork,
  type CourseCandidate,
  type LessonEstimateShape,
  type NextUnitInput,
} from "./session"
import type { CourseProgress, PartBuild } from "./status"
import { done, M1, partial, progress, row } from "./test-course"
import type {
  LessonPosition,
  SessionKind,
  SessionMinutes,
  SessionPosition,
} from "./types"

const TODAY = "2026-06-10"

const candidate = (
  id: string,
  p: CourseProgress,
  lastUsedAt: number | null,
  hadSession = false
): CourseCandidate => ({
  ...p,
  course: { ...p.course, id },
  lastUsedAt,
  hadSession,
})

const dueRows = (n: number, courseId = "c"): ScheduleRow[] =>
  Array.from({ length: n }, (_, i) => ({
    courseId,
    conceptId: `k${String(i).padStart(3, "0")}`,
    ...initialSchedule(true, "2026-06-01"),
  }))

describe("lead-in (v1.4 D20–D22)", () => {
  // l1 Completed; its concepts l1-k1… are scheduled, due or not.
  const lessonRow = (conceptId: string, due: boolean): ScheduleRow => ({
    courseId: "c",
    conceptId,
    ...initialSchedule(true, "2026-06-01"),
    ...(due ? {} : { dueDay: "2026-06-20" }),
  })
  const concepts = (n: number) =>
    Array.from({ length: n }, (_, i) => `l1-k${i + 1}`)
  const input = (
    over: Partial<Parameters<typeof assembleSession>[0]> = {},
    n = 3,
    due: string[] = []
  ) => ({
    kind: "standard" as SessionKind,
    minutes: 15 as SessionMinutes,
    today: TODAY,
    schedules: [
      ...dueRows(4),
      ...concepts(n).map((c) => lessonRow(c, due.includes(c))),
    ],
    reviewsAnsweredToday: 0,
    courses: [candidate("c", progress([done("l1")]), 5)],
    lessonConcepts: (_: string, lessonId: string) =>
      lessonId === "l1" ? [...concepts(n), "l1-k9"] : [],
    ...over,
  })
  const ids = (a: ReturnType<typeof assembleSession>) =>
    a.leadIn.map((l) => [l.row.conceptId, l.due])

  it("gives Lesson 2 Lesson 1's first three concepts after the regular reviews", () => {
    const a = assembleSession(input())
    expect(a.target).toEqual({ kind: "lesson", lessonId: "l2" })
    expect(a.reviews.map((r) => r.conceptId)).toEqual([
      "k000",
      "k001",
      "k002",
      "k003",
    ])
    expect(ids(a)).toEqual([
      ["l1-k1", false],
      ["l1-k2", false],
      ["l1-k3", false],
    ])
  })

  it("gives two from a source with two concepts", () => {
    expect(ids(assembleSession(input({}, 2)))).toEqual([
      ["l1-k1", false],
      ["l1-k2", false],
    ])
  })

  it("asks a lead-in concept that is due once, as a due lead-in", () => {
    const a = assembleSession(input({}, 3, ["l1-k2"]))
    expect(a.reviews.map((r) => r.conceptId)).not.toContain("l1-k2")
    expect(ids(a)).toContainEqual(["l1-k2", true])
  })

  it("still asks the three with the daily cap reached", () => {
    const a = assembleSession(input({ reviewsAnsweredToday: DAILY_CAP }))
    expect(a.reviews).toEqual([])
    expect(ids(a)).toHaveLength(3)
  })

  it("asks them in Full lesson", () => {
    const a = assembleSession(input({ kind: "full_lesson" }))
    expect(a.reviews).toEqual([])
    expect(ids(a)).toHaveLength(3)
  })

  it("asks exactly the three when no regular review is due", () => {
    const a = assembleSession({
      ...input(),
      schedules: concepts(3).map((c) => lessonRow(c, false)),
    })
    expect(a.reviews).toEqual([])
    expect(ids(a)).toHaveLength(3)
  })

  it.each<[string, Partial<Parameters<typeof assembleSession>[0]>]>([
    ["Reviews only", { kind: "reviews_only" }],
    ["Keep going", { keepGoing: true }],
    [
      "a session opening with a checkpoint",
      { courses: [candidate("c", progress([done("l1"), done("l2")]), 5)] },
    ],
    [
      "a lesson resumed past its first step",
      {
        courses: [
          candidate(
            "c",
            progress([done("l1"), row("l2", { position: { step: "read" } })]),
            5
          ),
        ],
      },
    ],
    [
      "a lesson with no Completed lesson before it (a skipped one is no source)",
      {
        courses: [
          candidate(
            "c",
            progress([
              row("l1", { skipped: true, position: { step: "read" } }),
            ]),
            5
          ),
        ],
      },
    ],
    ["no concept lookup (Today)", { lessonConcepts: undefined }],
  ])("gives none for %s", (_, over) => {
    expect(assembleSession(input(over)).leadIn).toEqual([])
  })
})

describe("session sizing", () => {
  it.each<[SessionKind, SessionMinutes, boolean, number]>([
    ["standard", 10, true, 10],
    ["standard", 15, true, 15],
    ["standard", 20, true, 20],
    ["standard", 30, true, 30],
    ["standard", 10, false, 20],
    ["standard", 15, false, 30],
    ["standard", 20, false, 40],
    ["standard", 30, false, 60],
    ["reviews_only", 10, false, 6],
    ["reviews_only", 30, true, 6],
    ["full_lesson", 30, true, 0],
  ])("%s, %i min, target %s → up to %i", (kind, minutes, hasTarget, n) => {
    expect(
      reviewCount({ kind, minutes, hasTarget, due: 100, capLeft: 100 })
    ).toBe(n)
  })

  it("never exceeds what is due or the cap", () => {
    const base = { kind: "standard" as const, minutes: 15 as const }
    expect(reviewCount({ ...base, hasTarget: true, due: 4, capLeft: 30 })).toBe(
      4
    )
    expect(reviewCount({ ...base, hasTarget: true, due: 40, capLeft: 3 })).toBe(
      3
    )
    expect(
      reviewCount({
        kind: "reviews_only",
        minutes: 15,
        hasTarget: false,
        due: 9,
        capLeft: 2,
      })
    ).toBe(2)
  })
})

describe("course choice", () => {
  const ready = candidate("ready", progress(), null)
  const older = candidate("older", progress([row("l1")]), 10)
  const newer = candidate("newer", progress([row("l1")]), 20)
  const readyUsed = candidate("ready-used", progress(), 30, true)
  const complete = candidate(
    "complete",
    progress(
      ["l1", "l2", "l3", "l4"].map((id) => done(id)),
      [...M1, "y1", "y2", "y3", "y4", "y5", "y6"]
    ),
    40,
    true
  )

  it("takes the given course whatever its status", () => {
    expect(chooseSessionCourse([ready, newer], "ready")?.course.id).toBe(
      "ready"
    )
    expect(chooseSessionCourse([complete, newer], "complete")?.course.id).toBe(
      "complete"
    )
  })

  it("otherwise takes the most recently used In progress course", () => {
    expect(chooseSessionCourse([older, newer, ready])?.course.id).toBe("newer")
  })

  it("a Ready course counts once it was an earlier session's course", () => {
    expect(chooseSessionCourse([older, newer, readyUsed])?.course.id).toBe(
      "ready-used"
    )
  })

  it("never picks a Complete or unused Ready course", () => {
    expect(chooseSessionCourse([ready, complete])).toBeNull()
  })

  it("rejects an unknown course id", () => {
    expect(() => chooseSessionCourse([ready], "nope")).toThrow()
  })
})

describe("assembly", () => {
  const base = {
    kind: "standard" as SessionKind,
    minutes: 15 as SessionMinutes,
    today: TODAY,
    schedules: dueRows(40),
    reviewsAnsweredToday: 0,
    courses: [candidate("c", progress([done("l1"), row("l2")]), 5)],
  }

  it("holds half a session of reviews, then the target", () => {
    const a = assembleSession(base)
    expect(a.courseId).toBe("c")
    expect(a.target).toEqual({ kind: "lesson", lessonId: "l2" })
    expect(a.reviews).toHaveLength(15)
    expect(a.due).toBe(40)
    expect(a.reviews[0].conceptId).toBe("k000")
  })

  it("respects reviews already answered today", () => {
    const a = assembleSession({ ...base, reviewsAnsweredToday: DAILY_CAP - 4 })
    expect(a.reviews).toHaveLength(4)
    expect(a.capLeft).toBe(4)
  })

  it("fills the session with reviews when there is no target", () => {
    const a = assembleSession({ ...base, courses: [] })
    expect(a).toMatchObject({ courseId: null, target: null })
    expect(a.reviews).toHaveLength(30)
  })

  it("full_lesson ignores checkpoints and holds no reviews (R9)", () => {
    const a = assembleSession({
      ...base,
      kind: "full_lesson",
      courses: [candidate("c", progress([done("l1"), done("l2")]), 5)],
    })
    expect(a.target).toEqual({ kind: "lesson", lessonId: "l3" })
    expect(a.reviews).toHaveLength(0)
  })

  it("reviews_only has no target", () => {
    const a = assembleSession({ ...base, kind: "reviews_only" })
    expect(a.target).toBeNull()
    expect(a.reviews).toHaveLength(6)
  })

  it("the given course becomes the session's course", () => {
    const a = assembleSession({
      ...base,
      courseId: "fresh",
      courses: [...base.courses, candidate("fresh", progress(), null)],
    })
    expect(a.courseId).toBe("fresh")
    expect(a.target).toEqual({ kind: "lesson", lessonId: "l1" })
  })

  it("picks each review's version at its cursor", () => {
    const r = { ...dueRows(1)[0], versionCursor: 3 }
    const versions = [
      { kind: "prompt" as const, index: 0 },
      { kind: "exercise" as const, exerciseId: "e1" },
    ]
    expect(reviewQueueItem(r, versions)).toEqual({
      courseId: "c",
      conceptId: "k000",
      version: versions[1],
    })
  })

  it("starts with reviews, else the target, else the summary", () => {
    const t = { kind: "lesson" as const, lessonId: "l1" }
    expect(initialSessionPosition({ reviews: [1], target: t })).toEqual({
      unit: "reviews",
      index: 0,
    })
    expect(initialSessionPosition({ reviews: [], target: t })).toEqual({
      unit: "lesson",
      lessonId: "l1",
    })
    expect(
      initialSessionPosition({
        reviews: [],
        target: { kind: "checkpoint", moduleId: "m1" },
      })
    ).toEqual({ unit: "checkpoint", moduleId: "m1", index: 0 })
    expect(initialSessionPosition({ reviews: [], target: null })).toEqual({
      unit: "end",
      screen: "summary",
    })
  })

  it("Keep going shows only with reviews or a target", () => {
    expect(wouldHoldWork({ reviews: [], target: null })).toBe(false)
    expect(wouldHoldWork({ reviews: dueRows(1), target: null })).toBe(true)
  })
})

describe("the budget rule", () => {
  // 15 minutes = 900 s. A 600 s unit needs 300 s left.
  const at = (remainingSeconds: number) => (900 - remainingSeconds) * 1000
  it.each([
    [301, true],
    [300, true],
    [299.999, false],
  ])("%d s left for a 600 s unit → %s", (left, fits) => {
    expect(
      budgetAllows({
        kind: "standard",
        minutes: 15,
        activeMs: at(left),
        estimateSeconds: 600,
      })
    ).toBe(fits)
  })

  it("full_lesson ignores it", () => {
    expect(
      budgetAllows({
        kind: "full_lesson",
        minutes: 15,
        activeMs: 10_000_000,
        estimateSeconds: 600,
      })
    ).toBe(true)
  })

  it("a checkpoint exercise needs 22.5 s", () => {
    const fits = (left: number) =>
      budgetAllows({
        kind: "standard",
        minutes: 10,
        activeMs: (600 - left) * 1000,
        estimateSeconds: EST.checkpointExercise,
      })
    expect(fits(22.5)).toBe(true)
    expect(fits(22.4)).toBe(false)
  })
})

describe("budget unit estimates", () => {
  const s: LessonEstimateShape = {
    guessCount: 2,
    readMinutes: 7,
    recallQueueLength: null,
  }
  it.each<[LessonPosition, number]>([
    [{ step: "guess", index: 0 }, 60],
    [{ step: "read" }, 420],
    // No boards after Recall (v1.4 FR-002); two exercises (FR-003).
    [{ step: "recall", phase: "write" }, 90 + 30 + 2 * 45],
    [{ step: "recall", phase: "tick" }, 30 + 2 * 45],
    [{ step: "done" }, 0],
  ])("%j → %i s", (p, seconds) => {
    expect(lessonUnitEstimate(p, s)).toBe(seconds)
  })

  it("uses the fixed Recall queue once it exists", () => {
    expect(
      lessonUnitEstimate(
        { step: "recall", phase: "exercises", index: 1 },
        { ...s, recallQueueLength: 2 }
      )
    ).toBe(45)
  })

  it.each<[LessonPosition, LessonPosition, boolean]>([
    [{ step: "guess", index: 0 }, { step: "guess", index: 1 }, false],
    [{ step: "read" }, { step: "recall", phase: "write" }, true],
    [
      { step: "recall", phase: "tick" },
      { step: "recall", phase: "exercises", index: 0 },
      false,
    ],
    [{ step: "recall", phase: "exercises", index: 1 }, { step: "done" }, false],
  ])("%j → %j starts a budget unit: %s", (from, to, starts) => {
    expect(startsBudgetUnit(from, to)).toBe(starts)
  })
})

describe("choosing the next unit", () => {
  const next = {
    target: { kind: "lesson" as const, lessonId: "l2" },
    estimateSeconds: 120,
  }
  const base: NextUnitInput = {
    kind: "standard",
    minutes: 15,
    activeMs: 0,
    finished: "reviews",
    next,
    madeCourseComplete: false,
  }
  const summary: SessionPosition = { unit: "end", screen: "summary" }

  it("moves on to the next target while the budget allows", () => {
    expect(nextSessionPosition(base)).toEqual({
      unit: "lesson",
      lessonId: "l2",
    })
    expect(
      nextSessionPosition({
        ...base,
        finished: "lesson",
        next: {
          target: { kind: "checkpoint", moduleId: "m1" },
          estimateSeconds: 45,
        },
      })
    ).toEqual({ unit: "checkpoint", moduleId: "m1", index: 0 })
  })

  it("ends when the next unit does not fit", () => {
    expect(nextSessionPosition({ ...base, activeMs: 841_000 })).toEqual(summary)
  })

  it("ends with no target left, course complete first if the session made it so", () => {
    expect(nextSessionPosition({ ...base, next: null })).toEqual(summary)
    expect(
      nextSessionPosition({ ...base, next: null, madeCourseComplete: true })
    ).toEqual({ unit: "end", screen: "course-complete" })
  })

  it("budget-end ends when the server agrees the item does not fit", () => {
    const pending = {
      position: { unit: "checkpoint", moduleId: "m1", index: 3 } as const,
      estimateSeconds: 45,
    }
    expect(
      nextSessionPosition({
        ...base,
        finished: "budget-end",
        activeMs: 880_000,
        pending,
      })
    ).toEqual(summary)
  })

  it("budget-end stays put when the server's budget still fits the item", () => {
    const position: SessionPosition = {
      unit: "checkpoint",
      moduleId: "m1",
      index: 3,
    }
    expect(
      nextSessionPosition({
        ...base,
        finished: "budget-end",
        activeMs: 300_000,
        pending: { position, estimateSeconds: 45 },
      })
    ).toEqual(position)
  })

  it("reviews_only ends with its review block, even with a target passed", () => {
    expect(nextSessionPosition({ ...base, kind: "reviews_only" })).toEqual(
      summary
    )
  })

  it("full_lesson ends with its lesson", () => {
    for (const finished of ["lesson", "skip-lesson"] as const) {
      expect(
        nextSessionPosition({ ...base, kind: "full_lesson", finished })
      ).toEqual(summary)
    }
  })

  it("skipping moves on under the budget rule", () => {
    expect(nextSessionPosition({ ...base, finished: "skip-lesson" })).toEqual({
      unit: "lesson",
      lessonId: "l2",
    })
  })
})

describe("player units", () => {
  const lesson: SessionPosition = { unit: "lesson", lessonId: "l1" }
  it.each<[SessionPosition, LessonPosition | null, string]>([
    [{ unit: "reviews", index: 2 }, null, "reviews"],
    [lesson, { step: "guess", index: 0 }, "guess"],
    [lesson, { step: "read" }, "read"],
    [lesson, { step: "recall", phase: "write" }, "recall-write-tick"],
    [lesson, { step: "recall", phase: "tick" }, "recall-write-tick"],
    [
      lesson,
      { step: "recall", phase: "exercises", index: 0 },
      "recall-exercises-answers",
    ],
    [lesson, { step: "done" }, "recall-exercises-answers"],
    [{ unit: "checkpoint", moduleId: "m1", index: 6 }, null, "checkpoint"],
    [{ unit: "end", screen: "summary" }, null, "end"],
  ])("%j / %j → %s", (s, l, kind) => {
    expect(playerUnitKind(s, l)).toBe(kind)
  })

  it("keys stay the same inside a unit and change between units", () => {
    expect(unitKey(lesson, { step: "recall", phase: "write" })).toBe(
      unitKey(lesson, { step: "recall", phase: "tick" })
    )
    expect(unitKey(lesson, { step: "recall", phase: "tick" })).not.toBe(
      unitKey(lesson, { step: "recall", phase: "exercises", index: 0 })
    )
    expect(unitKey({ unit: "reviews", index: 0 }, null)).toBe(
      unitKey({ unit: "reviews", index: 3, answered: "a" }, null)
    )
  })

  it("a lesson unit needs its position", () => {
    expect(() => playerUnitKind(lesson, null)).toThrow()
  })
})

// v1.2 D30, K1: session planning with unbuilt lessons and checkpoints.
describe("a partial course's session", () => {
  const l2Unbuilt = partial([done("l1")], ["l1"])
  const build = (state: PartBuild["state"]): PartBuild => ({
    id: "b1",
    seq: 1,
    courseId: "c",
    targetKind: "lesson",
    targetId: "l2",
    state,
    notBuiltReason: state === "not_built" ? "No sources" : null,
  })
  const base = {
    kind: "standard" as SessionKind,
    minutes: 15 as SessionMinutes,
    today: TODAY,
    schedules: dueRows(40),
    reviewsAnsweredToday: 0,
    courses: [candidate("c", l2Unbuilt, 5)],
  }

  it("prefers another course whose next lesson is built", () => {
    const waiting = candidate("waiting", l2Unbuilt, 50)
    const other = candidate("other", progress([row("l1")]), 10)
    expect(chooseSessionCourse([waiting, other])?.course.id).toBe("other")
    expect(chooseSessionCourse([waiting])?.course.id).toBe("waiting")
  })

  it("never takes an unbuilt target, nor jumps past it to a built one", () => {
    const later = partial([done("l1")], ["l1", "l3", "l4"])
    expect(sessionTarget("standard", later)).toBeNull()
    expect(sessionTarget("full_lesson", later)).toBeNull()
    const a = assembleSession({ ...base, courses: [candidate("c", later, 5)] })
    expect(a.target).toBeNull()
    expect(a.unbuilt).toEqual({
      target: { kind: "lesson", lessonId: "l2" },
      status: { status: "planned" },
    })
  })

  it.each<[PartBuild["state"] | "planned", number]>([
    ["queued", 15],
    ["building", 15],
    ["paused", 30],
    ["not_built", 30],
    ["planned", 30],
  ])(
    "budgets reviews as if there were a target only while its build is Queued or Building: %s → %i reviews",
    (state, reviews) => {
      const a = assembleSession({
        ...base,
        builds: state === "planned" ? [] : [build(state)],
      })
      expect(a.target).toBeNull()
      expect(a.reviews).toHaveLength(reviews)
    }
  )

  it("after the reviews, takes the lesson if it was built meanwhile and fits the budget", () => {
    // 15 reviews of 30 s took 7.5 of 15 minutes.
    const activeMs = 15 * EST.review * 1000
    const position = (cp: CourseProgress, estimateSeconds: number) => {
      const target = sessionTarget("standard", cp)
      return nextSessionPosition({
        kind: "standard",
        minutes: 15,
        activeMs,
        madeCourseComplete: false,
        finished: "reviews",
        next: target ? { target, estimateSeconds } : null,
      })
    }
    const built = partial([done("l1")], ["l1", "l2"])
    expect(position(built, 300)).toEqual({ unit: "lesson", lessonId: "l2" })
    // Still building: the session ends with its reviews.
    expect(position(l2Unbuilt, 300)).toEqual({
      unit: "end",
      screen: "summary",
    })
    // Built, but too long for what is left (450 s left < 1000 s / 2).
    expect(position(built, 1000)).toEqual({ unit: "end", screen: "summary" })
  })

  it("a full lesson prefers a course whose next lesson is built, not one with only a checkpoint built", () => {
    // "cp": all lessons of m1 done, checkpoint m1 built, l3 not built.
    const cpOnly = candidate(
      "cp",
      partial([done("l1"), done("l2")], ["l1", "l2"], ["m1"]),
      20
    )
    const lesson = candidate("ls", partial([done("l1")], ["l1", "l2"]), 10)
    expect(chooseSessionCourse([cpOnly, lesson])?.course.id).toBe("cp")
    expect(
      chooseSessionCourse([cpOnly, lesson], undefined, "full_lesson")?.course.id
    ).toBe("ls")
    const a = assembleSession({
      ...base,
      kind: "full_lesson",
      courses: [cpOnly, lesson],
    })
    expect(a).toMatchObject({
      courseId: "ls",
      target: { kind: "lesson", lessonId: "l2" },
    })
  })
})
