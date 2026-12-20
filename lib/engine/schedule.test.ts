import { describe, expect, it } from "vitest"

import { EASE_START } from "./constants"
import {
  applyReview,
  dueConcepts,
  initialSchedule,
  type ScheduleRow,
  type ScheduleState,
} from "./schedule"
import type { Grade } from "./types"

const D = "2026-05-01"

const row = (over: Partial<ScheduleState> = {}): ScheduleState => ({
  ...initialSchedule(true, D),
  ...over,
})

describe("initial rows", () => {
  it.each([
    [true, 2, "2026-05-03"],
    [false, 1, "2026-05-02"],
  ])("recalled %s → interval %i, due %s", (recalled, interval, due) => {
    expect(initialSchedule(recalled, D)).toEqual({
      lessonDay: D,
      dueDay: due,
      intervalDays: interval,
      ease: EASE_START,
      lastEventDay: D,
      laterDayReviews: 0,
      lastGrade: null,
      versionCursor: 0,
    })
  })
})

describe("applyReview", () => {
  it.each<
    [string, Partial<ScheduleState>, Grade, string, Partial<ScheduleState>]
  >([
    // remembered
    [
      "on time",
      { intervalDays: 2 },
      "remembered",
      "2026-05-03",
      { intervalDays: 5, ease: 2.6, dueDay: "2026-05-08" },
    ],
    [
      "after a long gap",
      { intervalDays: 2 },
      "remembered",
      "2026-05-21",
      { intervalDays: 50, ease: 2.6, dueDay: "2026-07-10" },
    ],
    [
      "early",
      { intervalDays: 10 },
      "remembered",
      "2026-05-04",
      { intervalDays: 25, ease: 2.6 },
    ],
    [
      "grows by at least one",
      { intervalDays: 1, ease: 1.3 },
      "remembered",
      "2026-05-02",
      { intervalDays: 2, ease: 1.4 },
    ],
    [
      "capped at 180 days",
      { intervalDays: 98, ease: 2.8 },
      "remembered",
      "2026-08-07",
      { intervalDays: 180, ease: 2.8, dueDay: "2027-02-03" },
    ],
    [
      "ease capped at 2.8",
      { intervalDays: 13, ease: 2.75 },
      "remembered",
      "2026-05-14",
      { intervalDays: 36, ease: 2.8 },
    ],
    // partly
    [
      "partly",
      { intervalDays: 10 },
      "partly",
      "2026-05-11",
      { intervalDays: 12, ease: 2.35, dueDay: "2026-05-23" },
    ],
    [
      "partly rounds",
      { intervalDays: 3 },
      "partly",
      "2026-05-04",
      { intervalDays: 4 },
    ],
    [
      "partly keeps at least one",
      { intervalDays: 1 },
      "partly",
      "2026-05-02",
      { intervalDays: 1 },
    ],
    [
      "partly ease floor",
      { intervalDays: 5, ease: 1.35 },
      "partly",
      "2026-05-06",
      { intervalDays: 6, ease: 1.3 },
    ],
    [
      "partly capped at 180 days",
      { intervalDays: 180 },
      "partly",
      "2026-10-28",
      { intervalDays: 180, dueDay: "2027-04-26" },
    ],
    [
      "partly just over the cap",
      { intervalDays: 151 },
      "partly",
      "2026-09-29",
      { intervalDays: 180 },
    ],
    [
      "partly just under the cap",
      { intervalDays: 150 },
      "partly",
      "2026-09-28",
      { intervalDays: 180 },
    ],
    // forgot
    [
      "forgot",
      { intervalDays: 40 },
      "forgot",
      "2026-06-10",
      { intervalDays: 1, ease: 2.3, dueDay: "2026-06-11" },
    ],
    [
      "forgot ease floor",
      { intervalDays: 3, ease: 1.4 },
      "forgot",
      "2026-05-04",
      { intervalDays: 1, ease: 1.3 },
    ],
  ])("%s", (_, before, grade, today, expected) => {
    const after = applyReview(row(before), grade, today)
    expect(after).toMatchObject({
      ...expected,
      lastEventDay: today,
      laterDayReviews: 1,
      lastGrade: grade,
    })
    expect(after.lessonDay).toBe(D)
    expect(after.versionCursor).toBe(0)
  })

  it("follows a sequence of on-time remembered reviews", () => {
    let r: ScheduleState = initialSchedule(true, D)
    const intervals: number[] = []
    const eases: number[] = []
    for (let i = 0; i < 6; i++) {
      r = applyReview(r, "remembered", r.dueDay)
      intervals.push(r.intervalDays)
      eases.push(r.ease)
    }
    expect(intervals).toEqual([5, 13, 35, 98, 180, 180])
    expect(eases).toEqual([2.6, 2.7, 2.8, 2.8, 2.8, 2.8])
    expect(r.laterDayReviews).toBe(6)
  })

  it("recovers after a lapse", () => {
    let r = applyReview(row({ intervalDays: 30 }), "forgot", "2026-06-01")
    expect(r).toMatchObject({
      intervalDays: 1,
      ease: 2.3,
      dueDay: "2026-06-02",
    })
    r = applyReview(r, "remembered", "2026-06-02")
    expect(r).toMatchObject({
      intervalDays: 2,
      ease: 2.4,
      dueDay: "2026-06-04",
    })
  })

  it("keeps other columns", () => {
    const r = { ...row(), courseId: "k", conceptId: "c", versionCursor: 3 }
    expect(applyReview(r, "partly", "2026-05-03")).toMatchObject({
      courseId: "k",
      conceptId: "c",
      versionCursor: 3,
    })
  })

  describe("same-day events", () => {
    const reviewed = applyReview(
      row({ intervalDays: 10 }),
      "remembered",
      "2026-05-11"
    )
    // interval 25, due 2026-06-05

    it.each(["remembered", "partly"] as const)(
      "a later %s changes nothing",
      (grade) => {
        expect(applyReview(reviewed, grade, "2026-05-11")).toBe(reviewed)
      }
    )

    it("a later forgot pulls the due day in to tomorrow, and nothing else", () => {
      expect(applyReview(reviewed, "forgot", "2026-05-11")).toEqual({
        ...reviewed,
        dueDay: "2026-05-12",
      })
    })

    it("a later forgot never pushes the due day out", () => {
      const forgot = applyReview(row(), "forgot", "2026-05-03") // due 05-04
      expect(applyReview(forgot, "forgot", "2026-05-03")).toEqual(forgot)
    })

    it("on the completion day, too", () => {
      // A checkpoint on the day its module was finished is not a review
      // event (R5), but the rule holds for any event on `last_event_day`.
      const fresh = initialSchedule(true, D)
      expect(applyReview(fresh, "remembered", D)).toBe(fresh)
      expect(applyReview(fresh, "forgot", D).dueDay).toBe("2026-05-02")
      expect(applyReview(fresh, "forgot", D).laterDayReviews).toBe(0)
    })
  })

  it.each(["remembered", "partly", "forgot"] as const)(
    "a %s dated before the last event (clock moved back) changes nothing",
    (grade) => {
      const reviewed = applyReview(row(), "remembered", "2026-05-11")
      expect(applyReview(reviewed, grade, "2026-05-09")).toBe(reviewed)
    }
  )
})

describe("dueConcepts", () => {
  const r = (
    courseId: string,
    conceptId: string,
    dueDay: string,
    lastEventDay: string
  ): ScheduleRow => ({
    ...row({ dueDay, lastEventDay }),
    courseId,
    conceptId,
  })
  const today = "2026-05-10"

  it("lists rows due by today, most overdue first", () => {
    const rows = [
      r("a", "x", "2026-05-10", "2026-05-08"),
      // Due later but reviewed longer ago: due day decides, not last event.
      r("a", "long", "2026-05-05", "2026-04-05"),
      r("a", "future", "2026-05-11", "2026-05-09"),
      r("a", "y", "2026-05-02", "2026-05-01"),
      r("b", "z", "2026-05-02", "2026-04-28"), // same due day, earlier last event
      r("b", "w", "2026-05-10", "2026-05-08"), // tie with a/x: by course
      r("a", "v", "2026-05-10", "2026-05-08"), // tie with a/x: by concept
      r("a", "today", "2026-05-11", today), // reviewed today
      r("a", "pulled", "2026-05-10", today), // reviewed today, then forgot
    ]
    expect(
      dueConcepts(rows, today).map((x) => `${x.courseId}/${x.conceptId}`)
    ).toEqual(["b/z", "a/y", "a/long", "a/v", "a/x", "b/w"])
  })
})
