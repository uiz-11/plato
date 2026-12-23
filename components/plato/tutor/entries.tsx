"use client"

// The entries of a lesson, as the page shows them (wireframes B). The
// learner's words stay exactly as sent and are never drawn as Markdown.

import type { EntryView } from "@/lib/tutor/page-state"
import type { Arrow, Box } from "@/lib/tutor/pieces"

import { Diagram } from "./diagram"
import { Prose } from "./prose"
import { useWords } from "@/components/plato/words"
import { keepEnd } from "@/lib/words/fit"
import { langOf } from "@/lib/words/lang"

const str = (v: unknown) => (typeof v === "string" ? v : "")

export function Entry({ entry }: { entry: EntryView }) {
  const w = useWords()
  if (entry.who === "learner")
    return (
      <div
        data-entry="learner"
        className="border-l-[3px] border-foreground/70 pl-3 text-sm leading-relaxed"
      >
        <div className="text-xs text-muted-foreground">
          {keepEnd(w["lesson.you"])}
        </div>
        <div
          lang={langOf(str(entry.text))}
          className="break-words whitespace-pre-wrap"
        >
          {str(entry.text)}
        </div>
      </div>
    )
  switch (entry.kind) {
    case "question":
      return (
        <div data-entry="question">
          <Prose className="font-semibold">
            {entry.own === true ? w["today.whatDoYouWantTo"] : str(entry.text)}
          </Prose>
        </div>
      )
    case "diagram":
      // Saved only after checkPiece (D5), so its boxes and arrows are sound.
      return (
        <div data-entry="diagram">
          <Diagram
            boxes={Array.isArray(entry.boxes) ? (entry.boxes as Box[]) : []}
            arrows={
              Array.isArray(entry.arrows) ? (entry.arrows as Arrow[]) : []
            }
            description={str(entry.description)}
          />
        </div>
      )
    case "outline": {
      const points = Array.isArray(entry.points) ? entry.points : []
      return (
        <div data-entry="outline" className="text-sm leading-relaxed">
          <ol className="list-decimal pl-6">
            {points.map((p, i) => (
              <li key={i} lang={langOf(str(p))}>
                {keepEnd(str(p))}
              </li>
            ))}
          </ol>
          {str(entry.left_out) && (
            <p className="mt-2">
              {keepEnd(w["lesson.leavingOut"](str(entry.left_out)))}
            </p>
          )}
        </div>
      )
    }
    default:
      return (
        <div data-entry="text">
          <Prose>{str(entry.text)}</Prose>
        </div>
      )
  }
}
