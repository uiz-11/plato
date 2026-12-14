// Server-side rendering of the player's content (§8.4): the HAST of an
// exercise or a brief to React nodes, once, for the page and for the
// look-back (v1.3 D12), so no Markdown or KaTeX code reaches the browser.

import { Brief, renderContent } from "@/components/plato/content"
import { CorrectionBox } from "@/components/plato/correction"
import type { RenderedOptions } from "@/lib/content/render"
import type {
  BriefView,
  CheckpointResultView,
  ExerciseItemView,
} from "@/lib/dal/player"

import type { CheckpointResultNodes } from "./checkpoint-result"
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
  // The box an affected exercise shows above its prompt (v1.5 D36).
  const correction = view.correction ? (
    <CorrectionBox
      id={`exercise-correction-${view.exercise.id}`}
      courseId={courseId}
      number={view.correction.number}
      newTab
    >
      {renderContent(view.correction.right, ctx)}
    </CorrectionBox>
  ) : undefined
  return {
    exercise: view.exercise,
    nodes,
    correction,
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
          corrections: b.corrections
            ? { markdown: b.markdown ?? "", list: b.corrections }
            : undefined,
        }}
      />,
    ])
  )
}

/** The checkpoint result's questions, answers and briefs as nodes (v1.3 D53, D56). */
export function resultNodes(
  courseId: string,
  result: CheckpointResultView
): CheckpointResultNodes {
  const ctx = { courseId, surface: "player" as const }
  return {
    heading: result.heading,
    score: result.score,
    nextLine: result.nextLine,
    groups: result.groups.map((g) => ({
      lessonId: g.lessonId,
      number: g.number,
      title: g.title,
      readMinutes: g.readMinutes,
      right: g.right,
      total: g.total,
      brief: result.briefs[g.lessonId]
        ? (briefNodes({ [g.lessonId]: result.briefs[g.lessonId]! })[
            g.lessonId
          ] ?? null)
        : null,
      rows: g.rows.map((r) => ({
        exerciseId: r.exerciseId,
        attemptId: r.attemptId,
        right: r.right,
        prompt: renderContent(r.prompt, ctx),
        answer: r.answer
          ? {
              label: r.answer.label,
              node: r.answer.hast
                ? renderContent(r.answer.hast, ctx)
                : r.answer.text,
            }
          : null,
      })),
    })),
  }
}
