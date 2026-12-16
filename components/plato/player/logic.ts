// The player runtime's decisions, as plain functions so they are tested
// without a browser (§8.4).

import type { Exercise } from "@/lib/content/schema"
import type { MarkedAnswer } from "@/lib/engine/marking"
import type { ItemAnswer } from "@/lib/engine/player"
import type { Confidence } from "@/lib/engine/types"

import type { ExerciseAnswered } from "./exercise"

/**
 * The id prefix of the brief inside a `BriefSheet` (`ContentContext.idPrefix`),
 * here so the server page and the sheet share it.
 */
export const BRIEF_SHEET_PREFIX = "brief-sheet"

export interface DraftCopy {
  key: string
  text: string
  /** The client's time of the last change. */
  updatedAt: number
}

/**
 * The draft to show on load: a local copy newer than the server's wins,
 * otherwise the server's (§8.4 Typed text). Null when there is neither.
 */
export function chooseDraft(
  local: DraftCopy | null,
  server: DraftCopy | null
): DraftCopy | null {
  if (local && (!server || local.updatedAt > server.updatedAt)) return local
  return server
}

/**
 * Runs one task at a time: a call made while another runs is dropped and
 * resolves to false. A unit's last event and **×** share one, so they cannot
 * race. `onBusy` reports when a task starts and ends.
 */
export function exclusiveRunner(onBusy: (busy: boolean) => void) {
  let busy = false
  return async (run: () => Promise<void>): Promise<boolean> => {
    if (busy) return false
    busy = true
    onBusy(true)
    try {
      await run()
      return true
    } finally {
      busy = false
      onBusy(false)
    }
  }
}

// --- Look-back (v1.3 D39–D46) -----------------------------------------------

import type { LessonStep } from "@/lib/engine/lesson"

import type { ExpectedPosition } from "@/lib/engine/player"

/** What the client keeps of a look-back screen to walk and label them. */
export interface LookBackScreenMeta {
  key: string
  /** The attempt the screen shows, for the screen's own answered item. */
  attemptId: string | null
  /** The lesson step the screen belongs to, for the steps row. */
  lessonId: string | null
  step: LessonStep | null
}

/** The screens a look-back from here walks: the live screen's own answered item is not one (D41). */
export function screensBefore<T extends LookBackScreenMeta>(
  screens: readonly T[],
  answered: string | undefined
): T[] {
  return screens.filter((s) => s.attemptId === null || s.attemptId !== answered)
}

/** The attempt the live position shows answered, if any. */
export function answeredAt(
  expected: ExpectedPosition | null
): string | undefined {
  const s = expected?.session
  if (s && (s.unit === "reviews" || s.unit === "checkpoint")) return s.answered
  const l = expected?.lesson
  if (l && l.step === "recall" && l.phase === "exercises") return l.answered
  return undefined
}

/** The index of the first screen of `step` in `lessonId`, or null when it has none (D45). */
export function firstScreenOf(
  screens: readonly LookBackScreenMeta[],
  lessonId: string,
  step: LessonStep
): number | null {
  const i = screens.findIndex((s) => s.lessonId === lessonId && s.step === step)
  return i < 0 ? null : i
}

/** **Back to …**: the live place in the words of its own heading (D42). */
export function backLabel(expected: ExpectedPosition | null): string {
  const s = expected?.session
  if (!s) return "Back"
  if (s.unit === "reviews") return `Back to review ${s.index + 1}`
  if (s.unit === "checkpoint") return `Back to exercise ${s.index + 1}`
  if (s.unit !== "lesson" || !expected?.lesson) return "Back"
  const l = expected.lesson
  switch (l.step) {
    case "guess":
      return `Back to guess ${l.index + 1}`
    case "read":
      return "Back to Read"
    case "recall":
      return l.phase === "exercises"
        ? `Back to exercise ${l.index + 1}`
        : "Back to Recall"
    case "done":
      // The lesson-complete screen names itself (`setBackLabel`, v1.4 D10).
      return "Back"
  }
}

/**
 * The saved Read section (D22) as a section number, or null to open at the
 * top: anything but a whole number below `count` (D24).
 */
export function parseReadPlace(
  text: string | null | undefined,
  count: number
): number | null {
  if (!text || !/^[0-9]+$/.test(text)) return null
  const n = Number(text)
  return n < count ? n : null
}

/**
 * The resume line's words (v1.6 FR-009, wireframe C): `days` is how many
 * learning days ago the learner stopped.
 */
export function resumeWords(days: number): string {
  if (days < 1) return "Picking up where you stopped"
  return `You stopped here ${days === 1 ? "yesterday" : `${days} days ago`}`
}

/**
 * The section reached (D21): the last `##` heading whose top is at or above
 * `line`, or the last section when the page is scrolled to its end.
 * `tops` are the headings' tops in document order; null is none reached.
 */
export function readSectionReached(
  tops: readonly number[],
  line: number,
  atEnd: boolean
): number | null {
  if (tops.length === 0) return null
  if (atEnd) return tops.length - 1
  let reached: number | null = null
  tops.forEach((top, i) => {
    if (top <= line) reached = i
  })
  return reached
}

/**
 * Rebuilds an answered exercise from what the server stored (§8.4), so a
 * reload shows its feedback. Null only when nothing was stored.
 */
export function exerciseAnsweredFrom(
  exercise: Pick<Exercise, "type">,
  stored: {
    answer: ItemAnswer | null
    correct: boolean | null
    confidence: Confidence | null
    selfMark: MarkedAnswer["selfMark"]
    grade: MarkedAnswer["grade"]
  } | null
): ExerciseAnswered | null {
  if (!stored) return null
  const answer = stored.answer
  return {
    answer:
      answer?.kind === "exercise" && answer.response.type === exercise.type
        ? answer
        : null,
    marked: {
      correct: stored.correct,
      confidence: stored.confidence,
      selfMark: stored.selfMark,
      grade: stored.grade,
    },
  }
}

/**
 * Whether a key press in the answer box reveals the answer (v1.3 D62):
 * **Enter** with no modifier, not a held key's repeat (it may come from a
 * key held on the previous prompt's **Next** or grade), and not one that
 * confirms an input method's candidate (`isComposing`, or `keyCode` 229 in
 * Safari).
 */
export function revealsOnEnter(e: {
  key: string
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  repeat: boolean
  isComposing: boolean
  keyCode: number
}): boolean {
  return (
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.repeat &&
    !e.isComposing &&
    e.keyCode !== 229
  )
}
