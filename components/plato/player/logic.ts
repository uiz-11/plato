// The player runtime's decisions, as plain functions so they are tested
// without a browser (§8.4).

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

// --- Look-back (v1.3 D35–D42) -----------------------------------------------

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

/** The screens a look-back from here walks: the live screen's own answered item is not one (D37). */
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

/** The index of the first screen of `step` in `lessonId`, or null when it has none (D41). */
export function firstScreenOf(
  screens: readonly LookBackScreenMeta[],
  lessonId: string,
  step: LessonStep
): number | null {
  const i = screens.findIndex((s) => s.lessonId === lessonId && s.step === step)
  return i < 0 ? null : i
}

/** **Back to …**: the live place in the words of its own heading (D38). */
export function backLabel(expected: ExpectedPosition | null): string {
  const s = expected?.session
  if (!s) return "Back"
  if (s.unit === "reviews") return `Back to review ${s.index + 1}`
  if (s.unit === "checkpoint") return `Back to exercise ${s.index + 1}`
  if (s.unit !== "lesson" || !expected?.lesson) return "Back"
  const l = expected.lesson
  switch (l.step) {
    case "warmup":
      return `Back to warm up ${l.index + 1}`
    case "guess":
      return `Back to guess ${l.index + 1}`
    case "read":
      return "Back to Read"
    case "recall":
      return l.phase === "exercises"
        ? `Back to exercise ${l.index + 1}`
        : "Back to Recall"
    case "answers":
    case "done":
      return "Back to Answers"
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
