// Scheduling: SM-2-lite with three grades (§7.4, D5, R2, R5, R10).

import { EASE_MAX, EASE_MIN, EASE_START, MAX_INTERVAL_DAYS } from "./constants"
import { addDays, daysBetween, minDay } from "./day"
import type { Day, Grade } from "./types"

/** A `concept_schedule` row's learning state (§6). */
export interface ScheduleState {
  lessonDay: Day
  dueDay: Day
  intervalDays: number
  ease: number
  lastEventDay: Day
  laterDayReviews: number
  lastGrade: Grade | null
  versionCursor: number
}

export interface ScheduleRow extends ScheduleState {
  courseId: string
  conceptId: string
}

/**
 * The row a concept gets when its lesson is completed on `day`: due in 2 days
 * if it was recalled in step 4, otherwise in 1 (R2).
 */
export function initialSchedule(recalled: boolean, day: Day): ScheduleState {
  const intervalDays = recalled ? 2 : 1
  return {
    lessonDay: day,
    dueDay: addDays(day, intervalDays),
    intervalDays,
    ease: EASE_START,
    lastEventDay: day,
    laterDayReviews: 0,
    lastGrade: null,
    versionCursor: 0,
  }
}

const clampEase = (ease: number) =>
  // Rounded to two places so repeated ±0.10 steps do not drift.
  Math.round(Math.min(EASE_MAX, Math.max(EASE_MIN, ease)) * 100) / 100

/**
 * Applies one review event graded `grade` on `today`. Only the first event on
 * a day updates the schedule; a later `forgot` that day only pulls the due
 * day in to tomorrow. An event dated before `last_event_day` (the clock moved
 * back) changes nothing.
 */
export function applyReview<T extends ScheduleState>(
  row: T,
  grade: Grade,
  today: Day
): T {
  if (today < row.lastEventDay) return row
  if (today === row.lastEventDay) {
    if (grade !== "forgot") return row
    return { ...row, dueDay: minDay(row.dueDay, addDays(today, 1)) }
  }
  const elapsed = daysBetween(row.lastEventDay, today)
  let interval: number
  let ease = row.ease
  switch (grade) {
    case "remembered":
      interval = Math.min(
        MAX_INTERVAL_DAYS,
        Math.max(
          row.intervalDays + 1,
          Math.round(Math.max(row.intervalDays, elapsed) * row.ease)
        )
      )
      ease += 0.1
      break
    case "partly":
      interval = Math.min(
        MAX_INTERVAL_DAYS,
        Math.max(1, Math.round(row.intervalDays * 1.2))
      )
      ease -= 0.15
      break
    case "forgot":
      interval = 1
      ease -= 0.2
      break
  }
  return {
    ...row,
    intervalDays: interval,
    ease: clampEase(ease),
    dueDay: addDays(today, interval),
    lastEventDay: today,
    laterDayReviews: row.laterDayReviews + 1,
    lastGrade: grade,
  }
}

/**
 * The due list (§7.7): rows due by today with no review event today, most
 * overdue first, then by `last_event_day`, then by course and concept id.
 */
export function dueConcepts<T extends ScheduleRow>(
  rows: readonly T[],
  today: Day
): T[] {
  return rows
    .filter((r) => r.dueDay <= today && r.lastEventDay < today)
    .sort(
      (a, b) =>
        cmp(a.dueDay, b.dueDay) ||
        cmp(a.lastEventDay, b.lastEventDay) ||
        cmp(a.courseId, b.courseId) ||
        cmp(a.conceptId, b.conceptId)
    )
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
