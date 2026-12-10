"use client"

import { useState } from "react"

import { BriefSheet, type SheetLesson } from "./player/brief-sheet"

/**
 * A _Completed_ lesson's title in _Syllabus_, which opens its brief to reread
 * (v1.3 FR-014, D4, WF-M1). `brief` is rendered with the page (D1), so
 * opening sends nothing; closing returns focus here.
 */
export function RereadTitle({
  lesson,
  className,
  brief,
  children,
}: {
  lesson: SheetLesson
  className: string
  brief: React.ReactNode
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-label={`Reread Lesson ${lesson.number}, ${lesson.title}`}
        className={className}
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      <BriefSheet open={open} onOpenChange={setOpen} lesson={lesson}>
        {brief}
      </BriefSheet>
    </>
  )
}
