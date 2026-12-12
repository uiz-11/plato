// Lessons (§7.3, spec F4): positions, skipping, warm-up, Recall exercise
// selection, completion and the celebration line.

import type { Lesson } from "@/lib/content/schema"

import {
  RECALL_EXERCISES_MAX,
  RECALL_EXERCISES_MIN,
  LEAD_IN_CONCEPTS,
} from "./constants"
import { UNBUILT_STATUS_WORD, unbuiltLine } from "./labels"
import {
  lessonNumber,
  lessonStatus,
  moduleOfLesson,
  statusOf,
  syllabusLessons,
  targetStatus,
  type CourseProgress,
  type LessonProgress,
  type PartBuild,
} from "./status"
import type { Day, LessonPosition } from "./types"

// --- Positions --------------------------------------------------------------

export type LessonStep = "guess" | "read" | "recall"

/** Where a lesson starts: Guess first (v1.4 FR-001: Warm up is gone). */
export function firstLessonPosition(): LessonPosition {
  return { step: "guess", index: 0 }
}

/** The counts that decide where each step ends. */
export interface LessonShape {
  guessCount: number
  /** `recall_queue`'s length, once the ticks are submitted. */
  recallQueueLength: number
}

export function lessonShape(
  lesson: Pick<Lesson, "guesses">,
  opts: { recallQueue: readonly string[] | null }
): LessonShape {
  return {
    guessCount: lesson.guesses.length,
    recallQueueLength: opts.recallQueue?.length ?? 0,
  }
}

/** The lesson events (§8.4) that move a lesson position. */
export type LessonEvent =
  | { kind: "guess-lock" }
  | { kind: "read-done" }
  | { kind: "recall-write" }
  | { kind: "recall-tick" }
  | { kind: "answer"; attemptId: string }
  | { kind: "answer-next" }

export class PositionError extends Error {}

/**
 * The position after `event`. Throws a `PositionError` when the event does
 * not belong at `position`, so a confused client cannot skip steps.
 * Steps: Guess first → Read → Recall (write, tick, exercises) → done.
 */
export function advanceLesson(
  position: LessonPosition,
  event: LessonEvent,
  shape: LessonShape
): LessonPosition {
  const wrong = () =>
    new PositionError(
      `${event.kind} does not apply at ${JSON.stringify(position)}`
    )
  switch (event.kind) {
    case "guess-lock":
      if (position.step !== "guess") throw wrong()
      return position.index + 1 < shape.guessCount
        ? { step: "guess", index: position.index + 1 }
        : { step: "read" }
    case "read-done":
      if (position.step !== "read") throw wrong()
      return { step: "recall", phase: "write" }
    case "recall-write":
      if (position.step !== "recall" || position.phase !== "write") {
        throw wrong()
      }
      return { step: "recall", phase: "tick" }
    case "recall-tick":
      if (position.step !== "recall" || position.phase !== "tick") {
        throw wrong()
      }
      return { step: "recall", phase: "exercises", index: 0 }
    case "answer":
      if (
        position.step !== "recall" ||
        position.phase !== "exercises" ||
        position.answered !== undefined
      ) {
        throw wrong()
      }
      return { ...position, answered: event.attemptId }
    case "answer-next":
      if (
        position.step !== "recall" ||
        position.phase !== "exercises" ||
        position.answered === undefined
      ) {
        throw wrong()
      }
      return position.index + 1 < shape.recallQueueLength
        ? { step: "recall", phase: "exercises", index: position.index + 1 }
        : { step: "done" }
  }
}

/** The step a position is in; `null` at `done`. */
export function stepOf(position: LessonPosition): LessonStep | null {
  return position.step === "done" ? null : position.step
}

/** Structural equality, for the expected-position check (§8.4). */
export function samePosition<T>(a: T, b: T): boolean {
  return canonical(a) === canonical(b)
}

function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null"
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`
  return `{${Object.keys(v)
    .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
    .sort()
    .map(
      (k) =>
        `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`
    )
    .join(",")}}`
}

// --- Skipping, undo, unskip, resume -----------------------------------------

export class LessonStateError extends Error {}

/**
 * *Mark as skipped* on any lesson that is not *Completed*, keeping its
 * position. A skip creates the row if there is none (position null). From the
 * player (`skip-lesson`), `sessionId` sets `last_session_id`. From the
 * Syllabus (no `sessionId`) it is kept, so Undo or *Unskip* leaves the lesson
 * exactly as it was. A Syllabus skip while the lesson's session is still open
 * therefore counts as skipped during that session, and that session does not
 * re-target it (§7.6).
 */
export function skipLesson(
  row: LessonProgress | undefined,
  lessonId: string,
  opts: { now: number; sessionId?: string }
): LessonProgress {
  if (lessonStatus(row) === "completed") {
    throw new LessonStateError(`Lesson ${lessonId} is completed`)
  }
  const base = row ?? emptyRow(lessonId, opts.now)
  return {
    ...base,
    skipped: true,
    lastSessionId: opts.sessionId ?? base.lastSessionId,
    updatedAt: opts.now,
  }
}

/**
 * Undo (the toast) and *Unskip* (the Syllabus) clear `skipped`. A row the
 * skip created (position null) is deleted instead, so a course whose only
 * change was that skip returns to *Ready*. Returns null for "delete".
 */
export function unskipLesson(
  row: LessonProgress | undefined,
  now: number
): LessonProgress | null {
  if (!row || lessonStatus(row) !== "skipped") {
    throw new LessonStateError(`Lesson ${row?.lessonId ?? ""} is not skipped`)
  }
  if (row.position === null) return null
  return { ...row, skipped: false, updatedAt: now }
}

export interface EnteredLesson {
  row: LessonProgress
  /** "Picking up where you stopped" (WF-E4.1). */
  pickingUp: boolean
}

/**
 * Where a lesson is entered: its saved position, or the first position when
 * it has none. A row stored at Warm up already reads as Guess first (v1.4
 * D26, `readPosition`).
 */
export function entryPosition(
  row: Pick<LessonProgress, "position"> | undefined
): LessonPosition {
  return row?.position ?? firstLessonPosition()
}

/**
 * Whether a lesson is at its first step, for the lead-in (v1.4 D20): no row,
 * or a row not _Completed_ at Guess first's first question. A row stored at
 * Warm up reads as that position, so it counts too. Only the position is
 * read.
 */
export function atFirstStep(
  row: Pick<LessonProgress, "position" | "completedAt"> | undefined
): boolean {
  if (!row) return true
  if (row.completedAt !== null) return false
  const p = row.position
  return p === null || (p.step === "guess" && p.index === 0)
}

/**
 * A lesson unit loads in a session: the row is created at the first position
 * if needed, a *Skipped* lesson resumes from its position (`skipped` cleared),
 * and `last_session_id` is set. "Picking up where you stopped" shows when the
 * lesson has a position from an earlier session.
 *
 * A *Completed* lesson only loads for its closing screen (position `done`,
 * WF-E7), which changes nothing, so its row is returned as it is.
 */
export function enterLesson(
  row: LessonProgress | undefined,
  lessonId: string,
  opts: { now: number; sessionId: string }
): EnteredLesson {
  if (row && lessonStatus(row) === "completed") {
    return { row, pickingUp: false }
  }
  const base = row ?? emptyRow(lessonId, opts.now)
  const pickingUp =
    base.position !== null && base.lastSessionId !== opts.sessionId
  const position = entryPosition(base)
  const unchanged =
    row !== undefined &&
    !row.skipped &&
    row.position !== null &&
    row.lastSessionId === opts.sessionId &&
    samePosition(row.position, position)
  if (unchanged) return { row, pickingUp: false }
  return {
    row: {
      ...base,
      skipped: false,
      position,
      lastSessionId: opts.sessionId,
      updatedAt: opts.now,
    },
    pickingUp,
  }
}

function emptyRow(lessonId: string, now: number): LessonProgress {
  return {
    lessonId,
    skipped: false,
    position: null,
    recallText: null,
    recallTicked: null,
    recallQueue: null,
    lastSessionId: null,
    completedAt: null,
    completedDay: null,
    updatedAt: now,
  }
}

// --- Warm up ----------------------------------------------------------------

/**
 * The lead-in's source (v1.4 D21): the other lesson in this course with the
 * latest `completed_at`, ties going to the later lesson in syllabus order. A
 * skipped lesson has none, so it is never the source. Null when no other
 * lesson is _Completed_, and then there is no lead-in.
 */
export function leadInSource(
  cp: CourseProgress,
  lessonId: string
): string | null {
  let best: { id: string; at: number } | null = null
  for (const id of syllabusLessons(cp.course)) {
    if (id === lessonId) continue
    const at = cp.lessons.get(id)?.completedAt ?? null
    if (at === null) continue
    // `>=` lets a later lesson in syllabus order win a tie.
    if (!best || at >= best.at) best = { id, at }
  }
  return best?.id ?? null
}

/** The lead-in's concepts: the source's first three, in authored order (D21). */
export function leadInConcepts(
  concepts: readonly string[]
): readonly string[] {
  return concepts.slice(0, LEAD_IN_CONCEPTS)
}

// --- Recall exercises -------------------------------------------------------

/**
 * A Recall queue as read (v1.4 D16). A queue stored before v1.4 can hold a
 * third exercise: only its first two distinct exercises are kept, with their
 * retries, and a position at or past the first dropped item reads as `done`
 * (Recall ends past its second exercise). Earlier positions keep their index.
 * A queue with at most two distinct exercises is returned as it is.
 */
export function readRecallQueue<P extends LessonPosition | null>(
  queue: readonly string[] | null,
  position: P
): { queue: string[] | null; position: P | { step: "done" } } {
  if (!queue) return { queue, position }
  const kept: string[] = []
  for (const id of queue) {
    if (kept.length === RECALL_EXERCISES_MAX) break
    if (!kept.includes(id)) kept.push(id)
  }
  const firstDropped = queue.findIndex((id) => !kept.includes(id))
  if (firstDropped === -1) return { queue: [...queue], position }
  const pastSecond =
    position?.step === "recall" &&
    position.phase === "exercises" &&
    position.index >= firstDropped
  return {
    queue: queue.filter((id) => kept.includes(id)),
    position: pastSecond ? { step: "done" } : position,
  }
}

/**
 * The Recall exercise queue, fixed when the ticks are submitted (§7.3, R13).
 * `n = clamp(missed, 2, 2)`: two (v1.4 FR-003). Candidates are the lesson's `recall` exercises
 * in authored order: first one per missed concept in concept order, then
 * unused ones on missed concepts, then unused ones on any concept. With
 * nothing missed, the first two candidates.
 */
export function selectRecallExercises(
  lesson: {
    concepts: readonly Pick<Lesson["concepts"][number], "id">[]
    exercises: readonly Pick<
      Lesson["exercises"][number],
      "id" | "pool" | "concepts"
    >[]
  },
  ticked: readonly string[]
): string[] {
  const candidates = lesson.exercises.filter((e) => e.pool === "recall")
  const missed = lesson.concepts
    .map((c) => c.id)
    .filter((id) => !ticked.includes(id))
  const n = Math.min(
    RECALL_EXERCISES_MAX,
    Math.max(RECALL_EXERCISES_MIN, missed.length)
  )
  if (missed.length === 0) return candidates.slice(0, n).map((e) => e.id)

  const chosen: string[] = []
  const take = (id: string) => {
    if (chosen.length < n && !chosen.includes(id)) chosen.push(id)
  }
  for (const c of missed) {
    const first = candidates.find((e) => e.concepts.includes(c))
    if (first) take(first.id)
  }
  for (const e of candidates) {
    if (e.concepts.some((c) => missed.includes(c))) take(e.id)
  }
  for (const e of candidates) take(e.id)
  return chosen
}

// --- Completion -------------------------------------------------------------

/**
 * Step 5 finished or skipped (R1): position `done` and `completed_at`. The
 * caller creates the concept schedules in the same transaction (§7.4).
 */
export function completeLesson(
  row: LessonProgress,
  opts: { now: number; day: Day }
): LessonProgress {
  if (lessonStatus(row) === "completed") {
    throw new LessonStateError(`Lesson ${row.lessonId} is already completed`)
  }
  return {
    ...row,
    skipped: false,
    position: { step: "done" },
    completedAt: opts.now,
    completedDay: opts.day,
    updatedAt: opts.now,
  }
}

/**
 * The celebration line (spec F4, WF-E7.1), from the course's state after the
 * completion. With *M* the next lesson in syllabus order:
 * - every lesson of the module now *Completed*: "Checkpoint N is open.";
 * - otherwise, on any lesson but the course's last: the hook, prefixed with
 *   "Next, Lesson M:" when *M* is not *Completed*;
 * - otherwise none.
 * A next part that is not built says its status instead: "Checkpoint N is
 * building.", "Next, Lesson M (queued): …" (v1.2 D31).
 */
export function celebrationLine(
  cp: CourseProgress,
  lesson: Pick<Lesson, "id" | "hook">,
  builds: readonly PartBuild[] = []
): string | null {
  const { course } = cp
  const mod = moduleOfLesson(course, lesson.id)
  if (mod.lessons.every((id) => statusOf(cp, id) === "completed")) {
    const n = course.modules.indexOf(mod) + 1
    const s = targetStatus(cp, { kind: "checkpoint", moduleId: mod.id }, builds)
    return s.status === "built"
      ? `Checkpoint ${n} is open.`
      : `${unbuiltLine(`Checkpoint ${n}`, s.status)}.`
  }
  const order = syllabusLessons(course)
  const next = order[order.indexOf(lesson.id) + 1]
  if (next === undefined || !lesson.hook) return null
  if (statusOf(cp, next) === "completed") return lesson.hook.text
  const s = targetStatus(cp, { kind: "lesson", lessonId: next }, builds)
  const status =
    s.status === "built" ? "" : ` (${UNBUILT_STATUS_WORD[s.status]})`
  return `Next, Lesson ${lessonNumber(course, next)}${status}: ${lesson.hook.text}`
}
