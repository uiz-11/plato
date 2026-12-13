"use client"

import { useMemo } from "react"

import { BriefSheet, type SheetLesson } from "./player/brief-sheet"
import {
  closeReread,
  openReread,
  rereadOpener,
  useReread,
} from "./reread-store"

/**
 * A _Completed_ lesson's title in _Syllabus_, which opens its brief to reread
 * (v1.3 FR-014, D18, WF-M1). `brief` is rendered with the page (D15), so
 * opening sends nothing; closing returns focus to the button that opened it:
 * this title, or the lesson's corrections mark, which opens the same sheet at
 * the first correction (v1.5 D28).
 */
export function RereadTitle({
  lesson,
  lessonId,
  className,
  brief,
  children,
}: {
  lesson: SheetLesson
  /** The lesson's id, which the corrections mark names to open the same sheet. */
  lessonId: string
  className: string
  brief: React.ReactNode
  children: React.ReactNode
}) {
  const shown = useReread()
  const open = shown.lessonId === lessonId
  // Back on the button whatever closed the sheet (D18); Safari doesn't focus
  // a clicked button, so "where focus was" isn't enough.
  const opener = useMemo<React.RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return rereadOpener()
      },
      set current(_) {},
    }),
    []
  )
  return (
    <>
      <button
        type="button"
        aria-label={`Reread Lesson ${lesson.number}, ${lesson.title}`}
        className={className}
        onClick={(e) => openReread(lessonId, "top", e.currentTarget)}
      >
        {children}
      </button>
      <BriefSheet
        open={open}
        onOpenChange={(next) => !next && closeReread()}
        lesson={lesson}
        atCorrection={shown.mode === "correction"}
        finalFocus={opener}
      >
        {brief}
      </BriefSheet>
    </>
  )
}

/**
 * *N correction(s)* in a *Completed* lesson's row (v1.5 D27, wireframes A2):
 * an underlined text button that opens the lesson's reread sheet at its first
 * correction.
 */
export function CorrectionsMark({
  lessonId,
  lessonNumber,
  count,
  className,
}: {
  lessonId: string
  lessonNumber: number
  count: number
  className?: string
}) {
  return (
    <button
      type="button"
      data-slot="corrections-mark"
      aria-label={`${count} ${count === 1 ? "correction" : "corrections"} to Lesson ${lessonNumber}`}
      className={className}
      onClick={(e) => openReread(lessonId, "correction", e.currentTarget)}
    >
      {count} {count === 1 ? "correction" : "corrections"}
    </button>
  )
}
