"use client"

import { useRef, useState } from "react"

import { BriefSheet, type SheetLesson } from "./player/brief-sheet"

/**
 * A _Completed_ lesson's title in _Syllabus_, which opens its brief to reread
 * (v1.3 FR-014, D18, WF-M1). `brief` is rendered with the page (D15), so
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
  // Back on the title whatever closed the sheet (D18); Safari doesn't focus a
  // clicked button, so "where focus was" isn't enough.
  const title = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={title}
        type="button"
        aria-label={`Reread Lesson ${lesson.number}, ${lesson.title}`}
        className={className}
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      <BriefSheet
        open={open}
        onOpenChange={setOpen}
        lesson={lesson}
        finalFocus={title}
      >
        {brief}
      </BriefSheet>
    </>
  )
}
