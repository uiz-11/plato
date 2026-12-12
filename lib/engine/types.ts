// Shapes the engine and the database share. The DB schema imports these to
// type its JSON columns; the engine never imports the DB (§3.1).

/** The finest resumable point inside a lesson (§7.3). */
export type LessonPosition =
  | { step: "warmup"; index: number }
  | { step: "guess"; index: number }
  | { step: "read" }
  | { step: "recall"; phase: "write" }
  | { step: "recall"; phase: "tick" }
  | { step: "recall"; phase: "exercises"; index: number; answered?: string }
  | { step: "done" }

/**
 * A lesson position as stored. Rows saved before v1.4 can be at Add to your
 * answers, which reads as `done` (v1.4 D7, `readPosition`).
 */
export type StoredLessonPosition =
  LessonPosition | { step: "answers"; index: number }

/** A stored position as the lesson reads it today (v1.4 D7). */
export function readPosition(p: StoredLessonPosition): LessonPosition {
  return p.step === "answers" ? { step: "done" } : p
}

/** Where a session is (§7.7). Lesson detail lives in `LessonPosition`. */
export type SessionPosition =
  | { unit: "reviews"; index: number; answered?: string }
  | { unit: "lesson"; lessonId: string }
  | { unit: "checkpoint"; moduleId: string; index: number; answered?: string }
  | { unit: "end"; screen: "course-complete" | "summary" }

/** The session lengths a learner can choose (spec F8). */
export type SessionMinutes = 10 | 15 | 20 | 30

export type SessionKind = "standard" | "reviews_only" | "full_lesson"
export type AttemptContext = "recall" | "review" | "checkpoint" | "warmup"
export type Confidence = "sure" | "not_sure" | "guess"
export type SelfMark = "full" | "partial" | "none"
export type Grade = "forgot" | "partly" | "remembered"

/** Player events (§8.4). */
export type PlayerEventKind =
  | "warmup-next"
  | "guess-lock"
  | "read-done"
  | "recall-write"
  | "recall-tick"
  | "answer"
  | "answer-next"
  | "skip-lesson"
  | "budget-end"
  | "continue"

/** A learning day, `YYYY-MM-DD` (§7.1). */
export type Day = string
