// The entries of a lesson, as the page shows them (wireframes B). The
// learner's words stay exactly as sent and are never drawn as Markdown.

import type { EntryView } from "@/lib/tutor/page-state"

import { Prose } from "./prose"
import { words } from "./words"

const str = (v: unknown) => (typeof v === "string" ? v : "")

export function Entry({ entry }: { entry: EntryView }) {
  if (entry.who === "learner")
    return (
      <div
        data-entry="learner"
        className="border-l-[3px] border-foreground/70 pl-3"
      >
        <div className="text-xs text-muted-foreground">{words.you}</div>
        <div className="break-words whitespace-pre-wrap">{str(entry.text)}</div>
      </div>
    )
  switch (entry.kind) {
    case "question":
      return (
        <div data-entry="question">
          <Prose className="font-bold">{str(entry.text)}</Prose>
        </div>
      )
    case "diagram":
      // Drawn by T003; until then the description is what the page has.
      return (
        <div
          data-entry="diagram"
          role="img"
          aria-label={str(entry.description)}
          className="rounded-md border p-3 text-sm"
        >
          {str(entry.description)}
        </div>
      )
    case "outline": {
      const points = Array.isArray(entry.points) ? entry.points : []
      return (
        <div data-entry="outline">
          <ol className="list-decimal pl-6">
            {points.map((p, i) => (
              <li key={i}>{str(p)}</li>
            ))}
          </ol>
          {str(entry.left_out) && (
            <p className="mt-2">
              {words.leftOut} {str(entry.left_out)}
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
