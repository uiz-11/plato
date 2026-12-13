// A correction in a brief (v1.5 T003, wireframes A1–A5; D23, D26): the dotted
// underline under its passage, and its box after the block that holds it.

import type { ReactNode } from "react"

import { CitationChip } from "./citation-chip"

/** The passage a correction is about: its words, with a dotted underline that says "see the box". */
export function CorrectionMark({
  boxId,
  children,
}: {
  /** The DOM id of the correction's box, which describes this text. */
  boxId: string
  children?: ReactNode
}) {
  return (
    <span
      data-slot="correction-mark"
      aria-describedby={boxId}
      className="underline decoration-muted-foreground decoration-dotted decoration-[1.5px] underline-offset-4"
    >
      {children}
    </span>
  )
}

/**
 * What is right, and the source it comes from (its chip, numbered as the
 * lesson's citations are). An `aside` named *Correction*; the underlined
 * passage is described by it.
 */
export function CorrectionBox({
  id,
  courseId,
  number,
  newTab,
  children,
}: {
  id: string
  courseId: string
  /** The source's number on the Sources tab, or null. */
  number: number | null
  newTab: boolean
  children?: ReactNode
}) {
  return (
    <aside
      id={id}
      tabIndex={-1}
      data-slot="correction"
      aria-label="Correction"
      className="my-4 scroll-mt-20 rounded-lg border bg-muted/40 p-3 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <div className="mb-1 text-xs font-semibold text-muted-foreground">
        Correction
      </div>
      {/* A paragraph, so the chip is a link in running text (WCAG 2.5.8). */}
      <p className="m-0">
        {children}
        {number !== null ? (
          <CitationChip courseId={courseId} number={number} newTab={newTab} />
        ) : null}
      </p>
    </aside>
  )
}
