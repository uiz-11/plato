"use client"

import { useRef } from "react"

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"

import { BRIEF_SHEET_PREFIX } from "./logic"
import { RESUME_GAP_PX } from "./read-place"

/** The lesson a whole-lesson sheet names in its header (v1.3 D16). */
export interface SheetLesson {
  number: number
  title: string
  readMinutes: number
}

/**
 * The brief, read-only, in a sheet (§9.1, R3). With `anchor` it is "In the
 * brief", scrolled to an exercise's anchor after an answer is submitted. With
 * `lesson` it is the whole lesson, from the top: _Syllabus_'s reread and the
 * checkpoint result's **Reread** (v1.3 D16). `children` is the brief rendered
 * with `BRIEF_SHEET_PREFIX`.
 */
export function BriefSheet({
  open,
  onOpenChange,
  children,
  finalFocus,
  ...target
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
  /** Where focus goes on close; by default, where it was before opening. */
  finalFocus?: React.RefObject<HTMLElement | null>
} & (
  | { anchor: string; lesson?: never; atCorrection?: never }
  | {
      lesson: SheetLesson
      anchor?: never
      /**
       * Open at the lesson's first correction (v1.5 D28): its block starts
       * `RESUME_GAP_PX` below the header and focus goes to its box.
       */
      atCorrection?: boolean
    }
)) {
  const body = useRef<HTMLDivElement>(null)

  // Once the sheet has opened (its focus and animation done), so neither
  // moves the scroll afterwards. `contentId()` under BRIEF_SHEET_PREFIX; not
  // imported, as it would bring the content renderer into the client bundle.
  const scrollToAnchor = (isOpen: boolean) => {
    if (isOpen && target.atCorrection) return toFirstCorrection()
    if (!isOpen || target.anchor === undefined) return
    const el = body.current?.querySelector<HTMLElement>(
      `#${CSS.escape(`${BRIEF_SHEET_PREFIX}-${target.anchor}`)}`
    )
    el?.scrollIntoView({ block: "start" })
  }

  // The first correction in the lesson's order: its passage's block, 48 px
  // below the header, and focus on its box (D28).
  const toFirstCorrection = () => {
    const el = body.current
    const mark = el?.querySelector<HTMLElement>('[data-slot="correction-mark"]')
    if (!el || !mark) return
    const block =
      mark.closest<HTMLElement>("p, li, h1, h2, h3, blockquote, pre, td, th") ??
      mark
    const gap = el.getBoundingClientRect().top + RESUME_GAP_PX
    el.scrollTop += block.getBoundingClientRect().top - gap
    const box = mark.getAttribute("aria-describedby")
    if (box) document.getElementById(box)?.focus({ preventScroll: true })
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={scrollToAnchor}
    >
      <SheetContent
        side="right"
        finalFocus={finalFocus}
        // A whole lesson opens at the top: focus its body, not the brief's
        // first link, which would scroll it down (D16).
        initialFocus={target.lesson ? body : undefined}
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        <SheetHeader className="border-b">
          {target.lesson ? (
            <>
              <SheetTitle className="pr-10">
                Lesson {target.lesson.number} · {target.lesson.title}
              </SheetTitle>
              <SheetDescription>
                ~{target.lesson.readMinutes} min read
              </SheetDescription>
            </>
          ) : (
            <SheetTitle>In the brief</SheetTitle>
          )}
        </SheetHeader>
        <div
          ref={body}
          tabIndex={target.lesson ? -1 : undefined}
          className="flex-1 overflow-y-auto px-4 pb-8 outline-none [&_.scroll-mt-20]:scroll-mt-4"
        >
          {children}
        </div>
      </SheetContent>
    </Sheet>
  )
}
