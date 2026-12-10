// Server-side rendering of the player's content (§8.4): the HAST of an
// exercise or a brief to React nodes, once, for the page and for the
// look-back (v1.3 D12), so no Markdown or KaTeX code reaches the browser.

import { Brief, renderContent } from "@/components/plato/content"
import type { RenderedOptions } from "@/lib/content/render"
import type { BriefView, ExerciseItemView } from "@/lib/dal/player"

import type { ExerciseItem, ExerciseNodes } from "./exercise"
import { BRIEF_SHEET_PREFIX } from "./logic"

/** An exercise's rendered fields as nodes, with its answer key (§8.4). */
export function exerciseItem(
  courseId: string,
  view: ExerciseItemView
): ExerciseItem {
  const ctx = { courseId, surface: "player" as const }
  const r = view.rendered
  const options = (o: RenderedOptions | undefined) =>
    o
      ? Object.fromEntries(
          Object.entries(o).map(([id, tree]) => [id, renderContent(tree, ctx)])
        )
      : undefined
  const nodes: ExerciseNodes = {
    prompt: renderContent(r.prompt, ctx),
    explanation: renderContent(r.explanation, ctx),
    scenario: r.scenario ? renderContent(r.scenario, ctx) : undefined,
    options: options(r.options),
    sentences: options(r.sentences),
    fixes: options(r.fixes),
  }
  return {
    exercise: view.exercise,
    nodes,
    briefKey: view.briefKey,
    draftKey: view.draftKey,
  }
}

/** Each brief a unit points to, rendered once for `BriefSheet` (§8.4). */
export function briefNodes(
  briefs: Record<string, BriefView>
): Record<string, React.ReactNode> {
  return Object.fromEntries(
    Object.entries(briefs).map(([key, b]) => [
      key,
      <Brief
        key={key}
        ctx={{
          courseId: b.courseId,
          surface: "player",
          lesson: b.lesson,
          guessPicks: b.guessPicks,
          idPrefix: BRIEF_SHEET_PREFIX,
        }}
      />,
    ])
  )
}
