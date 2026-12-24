"use client"

// A note and the whole page of an ended lesson (v2 wireframes D; decision
// D88). The diagram and the learner's words are drawn from their entries, the
// text parts through the lesson's own Markdown, with its source numbers.

import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { useId, useState } from "react"

import type { Cite, EntryView } from "@/lib/tutor/page-state"

import { Entry } from "./entries"
import { Prose } from "./prose"
import { CitesContext } from "./source-mark"
import { useWords } from "@/components/plato/words"
import { keepEnd } from "@/lib/words/fit"

/** The lesson's entries as its page drew them, without the box (D88). */
export function WholeEntries({
  entries,
  cites,
}: {
  entries: EntryView[]
  cites: Record<string, Cite>
}) {
  return (
    <CitesContext.Provider value={cites}>
      <div data-slot="whole-page" className="flex flex-col gap-4">
        {entries.map((e) => (
          <Entry key={e.id} entry={e} />
        ))}
      </div>
    </CitesContext.Provider>
  )
}

export interface NoteViewProps {
  diagram: EntryView | null
  explanation: string | null
  stuck: string | null
  said: EntryView[]
  question: string
  cites: Record<string, Cite>
}

/** The note's parts; a part with nothing is left out, the question always shows. */
export function NoteView({
  diagram,
  explanation,
  stuck,
  said,
  question,
  cites,
}: NoteViewProps) {
  const w = useWords()
  const [open, setOpen] = useState(false)
  const saidId = useId()
  return (
    <CitesContext.Provider value={cites}>
      <div data-slot="note" className="flex flex-col gap-6">
        {diagram && <Entry entry={diagram} />}
        {(explanation || said.length > 0) && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold">
                {keepEnd(w["subject.yourExplanation"])}
              </h2>
              {said.length > 0 && (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={saidId}
                  onClick={() => setOpen((o) => !o)}
                  className="inline-flex min-h-11 items-center gap-1 rounded-sm text-sm text-muted-foreground focus-ring md:min-h-0"
                >
                  {/* One flex item: keepEnd may give two, with the gap between. */}
                  <span>{keepEnd(w["subject.whatYouSaid"])}</span>
                  {open ? (
                    <ChevronUpIcon aria-hidden className="size-3.5" />
                  ) : (
                    <ChevronDownIcon aria-hidden className="size-3.5" />
                  )}
                </button>
              )}
            </div>
            {explanation && <Prose>{explanation}</Prose>}
            {open && (
              <div id={saidId} className="flex flex-col gap-3">
                {said.map((e) => (
                  <Entry key={e.id} entry={e} />
                ))}
              </div>
            )}
          </section>
        )}
        {stuck && (
          <section className="flex flex-col gap-2">
            <h2 className="text-base font-semibold">
              {keepEnd(w["subject.whereYouGotStuck"])}
            </h2>
            <Prose>{stuck}</Prose>
          </section>
        )}
        <section className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">
            {keepEnd(w["subject.thinkAboutItUntilNext"])}
          </h2>
          <Prose className="font-semibold">{question}</Prose>
        </section>
      </div>
    </CitesContext.Provider>
  )
}
