import { describe, expect, it } from "vitest"

import { DAILY_CAP } from "./constants"
import { initialSchedule, type ScheduleRow } from "./schedule"
import type { CourseProgress, PartBuild } from "./status"
import { done, M1, M2, partial, progress, row, skipped } from "./test-course"
import {
  todayCard,
  todayRows,
  todayView,
  type TodayCourse,
  type TodayInput,
} from "./today"

const TODAY = "2026-06-10"

const course = (
  id: string,
  p: CourseProgress,
  over: Partial<TodayCourse> = {}
): TodayCourse => ({
  ...p,
  course: { ...p.course, id, title: `Course ${id}` },
  lastUsedAt: null,
  hadSession: false,
  publishedAt: "2026-01-01T00:00:00Z",
  length: "~1 hr",
  ...over,
})

const due = (n: number, dueDay = TODAY): ScheduleRow[] =>
  Array.from({ length: n }, (_, i) => ({
    courseId: "a",
    conceptId: `k${i}`,
    ...initialSchedule(true, "2026-06-01"),
    dueDay,
  }))

const inProgress = (
  p = progress([
    done("l1"),
    row("l2", { position: { step: "recall", phase: "tick" } }),
  ])
) => course("a", p, { lastUsedAt: 10 })

const input = (over: Partial<TodayInput> = {}): TodayInput => ({
  today: TODAY,
  minutes: 15,
  latestShownUpDay: "2026-06-09",
  reviewsAnsweredToday: 0,
  schedules: [],
  courses: [],
  requests: [],
  published: [],
  ...over,
})

describe("Today's card", () => {
  it("1. welcome back after 14 days, with work to do", () => {
    const card = todayCard(
      input({
        latestShownUpDay: "2026-05-27",
        schedules: due(3),
        courses: [inProgress()],
      })
    )
    expect(card).toEqual({
      kind: "welcome-back",
      text: "Welcome back. Overdue reviews are spread over the next few days.",
      actions: ["start-session"],
    })
  })

  it("1 is not shown after 13 days, or with nothing to do", () => {
    expect(
      todayCard(
        input({
          latestShownUpDay: "2026-05-28",
          schedules: due(3),
          courses: [inProgress()],
        })
      ).kind
    ).toBe("session")
    expect(
      todayCard(
        input({
          latestShownUpDay: "2026-05-01",
          courses: [course("r", progress())],
        })
      ).kind
    ).toBe("ready")
  })

  it("2. a target and reviews: the session line", () => {
    const card = todayCard(
      input({ schedules: due(9), courses: [inProgress()] })
    )
    expect(card).toEqual({
      kind: "session",
      line: "9 reviews, then Lesson 2 from Recall",
      text: "Your session: 9 reviews, then Lesson 2 from Recall",
      reviewsOnlyMinutes: 3,
      actions: ["start-session", "reviews-only", "full-lesson"],
    })
  })

  it("2. Reviews only estimates the reviews it would hold", () => {
    const minutes = (n: number) =>
      todayCard(input({ schedules: due(n), courses: [inProgress()] }))
    expect(minutes(1)).toMatchObject({ reviewsOnlyMinutes: 1 })
    expect(minutes(4)).toMatchObject({ reviewsOnlyMinutes: 2 })
    expect(minutes(30)).toMatchObject({ reviewsOnlyMinutes: 3 })
  })

  it("2. one review reads singular, and the line follows the session length", () => {
    expect(
      todayCard(input({ schedules: due(1), courses: [inProgress()] }))
    ).toMatchObject({
      line: "1 review, then Lesson 2 from Recall",
    })
    expect(
      todayCard(
        input({ minutes: 10, schedules: due(40), courses: [inProgress()] })
      )
    ).toMatchObject({ line: "10 reviews, then Lesson 2 from Recall" })
  })

  it("2. a lesson with no position, a checkpoint, and no Full lesson when no lesson is left", () => {
    const next = progress([done("l1")])
    expect(
      todayCard(input({ schedules: due(2), courses: [inProgress(next)] }))
    ).toMatchObject({
      line: "2 reviews, then Lesson 2",
    })
    const lastCheckpoint = progress(
      ["l1", "l2", "l3", "l4"].map((id) => done(id)),
      M1
    )
    expect(
      todayCard(
        input({ schedules: due(2), courses: [inProgress(lastCheckpoint)] })
      )
    ).toMatchObject({
      line: "2 reviews, then Checkpoint 2",
      actions: ["start-session", "reviews-only"],
    })
  })

  it("2. a Skipped target names its step", () => {
    const p = progress(
      [
        skipped("l1", { position: { step: "read" } }),
        done("l2"),
        done("l3"),
        done("l4"),
      ],
      [...M2]
    )
    expect(
      todayCard(input({ schedules: due(2), courses: [inProgress(p)] }))
    ).toMatchObject({
      line: "2 reviews, then Lesson 1 from Read",
    })
  })

  it("3. a target and no reviews due: Next", () => {
    expect(todayCard(input({ courses: [inProgress()] }))).toEqual({
      kind: "next",
      target: "Lesson 2 from Recall",
      text: "Next: Lesson 2 from Recall.",
      actions: ["start-session", "full-lesson"],
    })
  })

  it("3. reviews done for today, after a review or at the cap", () => {
    expect(
      todayCard(input({ reviewsAnsweredToday: 4, courses: [inProgress()] }))
        .text
    ).toBe("Reviews done for today. Next: Lesson 2 from Recall.")
    const capped = todayCard(
      input({
        reviewsAnsweredToday: DAILY_CAP,
        schedules: due(5),
        courses: [inProgress()],
      })
    )
    expect(capped).toMatchObject({
      kind: "next",
      text: "Reviews done for today. Next: Lesson 2 from Recall.",
    })
  })

  it("4. no target, reviews due", () => {
    expect(todayCard(input({ schedules: due(7) }))).toEqual({
      kind: "reviews-due",
      count: 7,
      text: "7 reviews due",
      actions: ["start-reviews"],
    })
    expect(
      todayCard(
        input({ schedules: due(7), reviewsAnsweredToday: DAILY_CAP - 1 })
      )
    ).toMatchObject({ text: "1 review due" })
  })

  it("5. a Ready course: the most recently published one", () => {
    const card = todayCard(
      input({
        courses: [
          course("old", progress(), { publishedAt: "2026-01-01T00:00:00Z" }),
          course("new", progress(), {
            publishedAt: "2026-03-01T00:00:00Z",
            length: "~40 min",
          }),
        ],
      })
    )
    expect(card).toEqual({
      kind: "ready",
      courseId: "new",
      title: "Course new",
      meta: "4 lessons · ~40 min",
      text: "Course new is ready",
      actions: ["start-lesson-1"],
    })
  })

  it("6. nothing published", () => {
    expect(todayCard(input())).toEqual({
      kind: "first-run",
      text: "What do you want to learn?",
      actions: ["request-course"],
    })
  })

  describe("7. all caught up", () => {
    const complete = course(
      "x",
      progress(
        ["l1", "l2", "l3", "l4"].map((id) => done(id)),
        [...M1, ...M2]
      )
    )
    it.each<[string, Partial<TodayInput>, string]>([
      ["nothing scheduled", {}, "All caught up."],
      [
        "due tomorrow",
        { schedules: due(2, "2026-06-11") },
        "All caught up. Next reviews tomorrow.",
      ],
      [
        "due in 5 days",
        { schedules: [...due(1, "2026-06-15"), ...due(1, "2026-06-20")] },
        "All caught up. Next reviews in 5 days.",
      ],
      [
        "the cap reached with reviews still due",
        { schedules: due(4), reviewsAnsweredToday: DAILY_CAP },
        "All caught up. Next reviews tomorrow.",
      ],
    ])("%s", (_, over, text) => {
      expect(todayCard(input({ courses: [complete], ...over }))).toEqual({
        kind: "caught-up",
        text,
        actions: ["request-course"],
      })
    })
  })
})

describe("rows below the card", () => {
  it("In progress rows, most recently used first, with an open checkpoint", () => {
    const rows = todayRows({
      courses: [
        course("a", progress([done("l1")]), { lastUsedAt: 5 }),
        course("b", progress([done("l1"), done("l2")]), { lastUsedAt: 9 }),
        course("r", progress()),
      ],
      requests: [],
      published: [],
    })
    expect(rows.inProgress).toEqual([
      {
        courseId: "b",
        title: "Course b",
        meta: "2 of 4 completed · Checkpoint 1 open",
        progress: { completed: 2, total: 4 },
      },
      {
        courseId: "a",
        title: "Course a",
        meta: "1 of 4 completed",
        progress: { completed: 1, total: 4 },
      },
    ])
    expect(rows.ready).toEqual([
      { courseId: "r", title: "Course r", meta: "4 lessons · ~1 hr" },
    ])
  })

  it("requests that are Not started or Not built, newest first, and builds in queue order", () => {
    const rows = todayRows({
      courses: [],
      requests: [
        { id: "r1", text: "Old", createdAt: 1 },
        { id: "r2", text: "Built", createdAt: 2 },
        { id: "r3", text: "Refused", createdAt: 3 },
        { id: "r4", text: "Queued", createdAt: 4 },
        { id: "r5", text: "Later", createdAt: 5 },
        { id: "r6", text: "Running", createdAt: 6 },
      ],
      published: [{ requestId: "r2" }],
      builds: [
        {
          id: "b3",
          seq: 3,
          requestId: "r3",
          state: "not_built",
          notBuiltReason: "Too broad",
          finishedAt: 7,
        },
        {
          id: "b2",
          seq: 2,
          requestId: "r4",
          state: "queued",
          notBuiltReason: null,
          finishedAt: null,
        },
        {
          id: "b1",
          seq: 1,
          origin: "app",
          requestId: "r6",
          state: "building",
          notBuiltReason: null,
          finishedAt: null,
        },
      ],
    })
    // Submitted first, so first in the queue, though requested later.
    expect(rows.builds).toEqual([
      {
        id: "r6",
        text: "Running",
        buildId: "b1",
        status: "building",
        build: "building",
      },
      {
        id: "r4",
        text: "Queued",
        buildId: "b2",
        status: "building",
        build: "queued",
      },
    ])
    expect(rows.requested).toEqual([
      { id: "r5", text: "Later", status: "not_started" },
      {
        id: "r3",
        text: "Refused",
        buildId: "b3",
        status: "not_built",
        reason: "Too broad",
      },
      { id: "r1", text: "Old", status: "not_started" },
    ])
  })

  it("todayView combines the card and rows", () => {
    const v = todayView(input())
    expect(v.card.kind).toBe("first-run")
    expect(v).toMatchObject({
      inProgress: [],
      ready: [],
      builds: [],
      requested: [],
    })
  })
})

// v1.2 FR-011, D31: Today's next activity when it is not built.
describe("Today's card with an unbuilt next activity", () => {
  const l2 = (
    state: PartBuild["state"],
    reason: string | null = null,
    stage?: PartBuild["stage"]
  ) => ({
    stage,
    id: "b1",
    seq: 1,
    courseId: "a",
    targetKind: "lesson" as const,
    targetId: "l2",
    state,
    notBuiltReason: reason,
  })
  const waiting = course("a", partial([done("l1")], ["l1"]), { lastUsedAt: 10 })

  it("shows the build status instead of a start action", () => {
    const card = todayCard(
      input({ courses: [waiting], parts: [l2("building")] })
    )
    expect(card).toMatchObject({
      kind: "unbuilt",
      text: "Lesson 2 is building",
      actions: ["view-build", "open-course"],
      next: {
        courseId: "a",
        target: "Lesson 2",
        status: { status: "building", buildId: "b1" },
        block: null,
      },
    })
    expect(card.actions).not.toContain("start-session")
    expect(card.actions).not.toContain("full-lesson")
  })

  it("says why it wasn't built", () => {
    const card = todayCard(
      input({ courses: [waiting], parts: [l2("not_built", "No sources")] })
    )
    expect(card).toMatchObject({
      kind: "unbuilt",
      text: "Lesson 2 wasn't built",
      next: { status: { status: "not_built", reason: "No sources" } },
    })
  })

  it("offers Try again with the reason on one line, unless ChatGPT cannot build (D48, D49)", () => {
    const reason = "The sources fell short.\nSecond line."
    const parts = [l2("not_built", reason)]
    expect(todayCard(input({ courses: [waiting], parts }))).toMatchObject({
      kind: "unbuilt",
      next: {
        detail: "The sources fell short.",
        retry: { kind: "lesson", id: expect.any(String) },
      },
    })
    expect(
      todayCard(
        input({ courses: [waiting], parts, buildBlock: "not_connected" })
      )
    ).toMatchObject({ kind: "unbuilt", next: { retry: null } })
  })

  it("says the failed step as one plain sentence, with Try again's words while ChatGPT can build (v1.6 FR-010; D1)", () => {
    const raw = "passages/a.md: unsupported claim (and 69 more problems)"
    const detail = (stage: PartBuild["stage"], buildBlock?: "not_connected") =>
      (
        todayCard(
          input({
            courses: [waiting],
            parts: [l2("not_built", raw, stage)],
            buildBlock,
          })
        ) as { next: { detail: string } }
      ).next.detail
    expect(detail("write")).toBe(
      "Lesson 2's draft didn't pass Plato's checks; you can try again."
    )
    expect(detail("check")).toBe(
      "Lesson 2 didn't pass Plato's review; you can try again."
    )
    expect(detail("publish")).toBe(
      "Lesson 2 couldn't be added to the course; you can try again."
    )
    // ChatGPT can't build: no Try again, so the first part only.
    expect(detail("check", "not_connected")).toBe(
      "Lesson 2 didn't pass Plato's review."
    )
  })

  it("shows the connection action when ChatGPT cannot build (FR-003)", () => {
    const card = todayCard(
      input({ courses: [waiting], buildBlock: "not_connected" })
    )
    expect(card).toMatchObject({
      kind: "unbuilt",
      text: "Lesson 2 is waiting for ChatGPT",
      actions: ["open-settings", "open-course"],
      next: { block: "not_connected" },
    })
    // A usage limit has nothing to fix in Settings.
    expect(
      todayCard(input({ courses: [waiting], buildBlock: "usage_limit" }))
        .actions
    ).toEqual(["open-course"])
  })

  it("still starts the due reviews, and says what comes after them", () => {
    const card = todayCard(
      input({ courses: [waiting], schedules: due(4), parts: [l2("queued")] })
    )
    expect(card).toMatchObject({
      kind: "session",
      line: "4 reviews",
      text: "Your session: 4 reviews. Lesson 2 is queued.",
      actions: ["start-session"],
    })
  })

  it("a Ready course whose first lesson is still building shows its status", () => {
    const fresh = course("a", partial([], []))
    expect(
      todayCard(
        input({
          courses: [fresh],
          parts: [{ ...l2("building"), targetId: "l1" }],
        })
      )
    ).toMatchObject({ kind: "unbuilt", text: "Lesson 1 is building" })
  })

  it("a part that wasn't built keeps its reason and build page when ChatGPT cannot build", () => {
    const card = todayCard(
      input({
        courses: [waiting],
        parts: [l2("not_built", "No sources")],
        buildBlock: "not_connected",
      })
    )
    expect(card).toMatchObject({
      kind: "unbuilt",
      text: "Lesson 2 wasn't built",
      actions: ["view-build", "open-course"],
      next: { block: null, detail: "No sources" },
    })
  })

  it("a planned part points to the course; a queued one will show up", () => {
    expect(todayCard(input({ courses: [waiting] }))).toMatchObject({
      text: "Lesson 2 is planned",
      actions: ["open-course"],
      next: { detail: "Build it from the course's Syllabus." },
    })
    expect(
      todayCard(input({ courses: [waiting], parts: [l2("queued")] }))
    ).toMatchObject({
      next: { detail: "It'll show up here when it's ready." },
    })
  })

  it("keeps the connection action on a session card whose reviews come first (FR-003)", () => {
    const card = todayCard(
      input({
        courses: [waiting],
        schedules: due(4),
        buildBlock: "not_connected",
      })
    )
    expect(card).toMatchObject({
      kind: "session",
      text: "Your session: 4 reviews. Lesson 2 is waiting for ChatGPT.",
      actions: ["start-session", "open-settings"],
    })
  })

  it("does not hide a Ready course that can start", () => {
    const fresh = course("b", progress(), {
      publishedAt: "2026-01-02T00:00:00Z",
    })
    expect(
      todayCard(input({ courses: [waiting, fresh], parts: [l2("queued")] }))
    ).toMatchObject({ kind: "ready", courseId: "b" })
  })

  it("offers the newest Ready course that can start, not a newer unbuilt one", () => {
    const older = course("b", progress())
    const newer = course("c", partial([], []), {
      publishedAt: "2026-02-01T00:00:00Z",
    })
    expect(todayCard(input({ courses: [older, newer] }))).toMatchObject({
      kind: "ready",
      courseId: "b",
    })
  })
})
