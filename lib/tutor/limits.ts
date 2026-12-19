// Time, the limit and the end of a lesson (v2 plan: Time and the limit, How a
// lesson ends; decisions D90–D97). Everything takes the database and the time,
// so tests use their own.

import { and, eq, gt, isNull } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, lesson, subject } from "@/lib/db/schema"

import { wakeLesson } from "./events"

/** A lesson ends at 1.5 times its agreed length, or at 30 messages (FR-006). */
export const LIMIT_FACTOR = 1.5
export const MAX_MESSAGES = 30
/** A lesson whose length was never agreed counts as this long (D90). */
export const DEFAULT_MINUTES = 15
/** The page's signal counts the time since the last one only up to this (plan: There). */
export const SIGNAL_GAP_MS = 40_000
/** A lesson ends this long after the learner was last there (FR-007). */
export const AWAY_MS = 30 * 60_000

type Lesson = typeof lesson.$inferSelect

export interface Measure {
  /** The agreed length in minutes. */
  minutes: number
  /** Time the learner was there since the lesson began, in ms. */
  hereMs: number
  /** The learner's messages since the lesson began. */
  messages: number
  limitMs: number
  reached: boolean
}

/** What a lesson has used, and whether the next message is its last (D91). */
export function measure(db: Db, l: Lesson): Measure {
  const minutes =
    db
      .select({ m: subject.lessonMinutes })
      .from(subject)
      .where(eq(subject.id, l.subjectId))
      .get()?.m ?? DEFAULT_MINUTES
  const messages = db
    .select({ id: entry.id })
    .from(entry)
    .where(
      and(
        eq(entry.lessonId, l.id),
        eq(entry.who, "learner"),
        gt(entry.id, l.startEntryId)
      )
    )
    .all().length
  const limitMs = minutes * LIMIT_FACTOR * 60_000
  return {
    minutes,
    hereMs: l.hereMs,
    messages,
    limitMs,
    reached: l.hereMs >= limitMs || messages >= MAX_MESSAGES,
  }
}

/** Whether a started lesson that has not ended is at its limit (D91). */
export function limitReached(db: Db, lessonId: string): boolean {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.agreedAt === null || l.startedAt === null || l.endedAt !== null)
    return false
  return measure(db, l).reached
}

/**
 * The learner is there (D92): the time since the last signal, from whichever
 * page it came, is added when it is 40 s or less; the time is remembered
 * either way. An ended lesson takes none.
 */
export function signal(db: Db, lessonId: string, at: number): void {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.endedAt !== null) return
  const gap = l.lastHereAt === null ? 0 : at - l.lastHereAt
  db.update(lesson)
    .set({
      lastHereAt: at,
      hereMs: l.hereMs + (gap > 0 && gap <= SIGNAL_GAP_MS ? gap : 0),
    })
    .where(eq(lesson.id, lessonId))
    .run()
}

/** Ends the lesson, once (D93). Returns whether this call ended it. */
export function endLesson(db: Db, lessonId: string, at: number): boolean {
  const changed = db
    .update(lesson)
    .set({ endedAt: at })
    .where(and(eq(lesson.id, lessonId), isNull(lesson.endedAt)))
    .run().changes
  if (changed) wakeLesson(lessonId)
  return changed > 0
}

/** The minutes as the tutor is told them (D94). */
export function timeLine(m: Measure): string {
  const used = Math.floor(m.hereMs / 60_000)
  const left = Math.max(0, m.minutes - used)
  return `Time: the lesson was agreed at ${m.minutes} minutes. The learner has been here ${used} minutes of it, so ${left} minutes are left.`
}

/** What Plato tells the tutor on the last turn (D94). */
export const CLOSE_NOW =
  "The lesson has reached its limit. This is your last turn: close the lesson now. Say in a sentence or two what the learner did and what is left for next time, set `close` to true, and do not ask a question."
