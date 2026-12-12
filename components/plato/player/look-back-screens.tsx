import { reviewItemLabel } from "@/lib/engine/labels"
import { renderContent } from "@/components/plato/content"
import { LessonBrief } from "@/components/plato/lesson-brief"
import type { LookBackItem, LookBackView } from "@/lib/dal/lookback"
import type { ExerciseItemView } from "@/lib/dal/player"
import type { LessonStep } from "@/lib/engine/lesson"

import { exerciseAnsweredFrom } from "./logic"
import {
  AnswersNoteLook,
  ExerciseLook,
  GuessLook,
  PromptLook,
  RecallNotesLook,
} from "./look-back-views"
import { briefNodes, exerciseItem } from "./nodes"

// The look-back list as screens (v1.3 D12): each item's content rendered here,
// on the server, once, so the client gets nodes and no Markdown or KaTeX code.

/** One screen of a look-back: what the client walks. */
export interface LookBackScreen {
  key: string
  kind: LookBackItem["kind"]
  /** The attempt the screen shows, for the live screen's own item (D41). */
  attemptId: string | null
  lessonId: string | null
  /** The lesson step, for the steps row. */
  step: LessonStep | null
  /** The screen's own heading, also announced to screen readers. */
  label: string
  /** A review's place in the queue, for the progress segments (A7); null for other screens. */
  review: { index: number; total: number } | null
  node: React.ReactNode
}

const STEP: Record<LookBackItem["kind"], LessonStep | null> = {
  review: null,
  // A warm-up answered before v1.4 (D26): no step segment to mark.
  warmup: null,
  guess: "guess",
  read: "read",
  "recall-notes": "recall",
  "recall-exercise": "recall",
  // Notes stuck at Add to your answers before v1.4 (D9): the end of Recall.
  "answers-note": "recall",
  "checkpoint-exercise": null,
}

/** An exercise's stored answer as the card shows it; every exercise attempt has a grade. */
function answeredOf(
  exercise: Parameters<typeof exerciseAnsweredFrom>[0],
  a: Omit<NonNullable<Parameters<typeof exerciseAnsweredFrom>[1]>, "grade"> & {
    grade:
      NonNullable<Parameters<typeof exerciseAnsweredFrom>[1]>["grade"] | null
  }
) {
  return exerciseAnsweredFrom(exercise, {
    ...a,
    grade: a.grade ?? (a.correct ? "remembered" : "forgot"),
  })
}

/** Counts of each kind in a scope, for "Guess 1 of 2". */
function countOf(items: LookBackItem[], kind: string, lessonId: string | null) {
  return items.filter(
    (i) =>
      i.kind === kind &&
      (lessonId === null || ("lessonId" in i && i.lessonId === lessonId))
  ).length
}

export function lookBackScreens(list: LookBackView): LookBackScreen[] {
  const briefs = briefNodes(list.briefs)
  const seen = new Map<string, number>()
  const next = (kind: string, lessonId: string | null) => {
    const k = `${kind}|${lessonId}`
    const n = (seen.get(k) ?? 0) + 1
    seen.set(k, n)
    return n
  }
  return list.items.map((item, index): LookBackScreen => {
    const base = {
      key: `${item.kind}-${index}`,
      kind: item.kind,
      attemptId: "attemptId" in item ? item.attemptId : null,
      lessonId: "lessonId" in item ? item.lessonId : null,
      step: STEP[item.kind],
      review: null,
    }
    switch (item.kind) {
      case "review": {
        const r = item.review
        const ctx = { courseId: r.courseId, surface: "player" as const }
        const label = reviewItemLabel(item.index, item.total, r.courseTitle)
        const review = { index: item.index, total: item.total }
        if (r.version.kind === "prompt")
          return {
            ...base,
            label,
            review,
            node: (
              <PromptLook
                prompt={renderContent(r.version.prompt, ctx)}
                answer={renderContent(r.version.answer, ctx)}
                typed={item.typed}
                grade={item.grade}
              />
            ),
          }
        const view = r.version as ExerciseItemView
        const shown = exerciseItem(r.courseId, view)
        return {
          ...base,
          label,
          review,
          node: (
            <ExerciseLook
              item={shown}
              answered={answeredOf(shown.exercise, item)}
              brief={briefs[shown.briefKey] ?? null}
            />
          ),
        }
      }
      case "warmup": {
        const n = next("warmup", item.lessonId)
        const total = countOf(list.items, "warmup", item.lessonId)
        const ctx = { courseId: item.courseId, surface: "player" as const }
        return {
          ...base,
          label: `Warm up ${n} of ${total}`,
          node: (
            <PromptLook
              prompt={renderContent(item.prompt, ctx)}
              answer={renderContent(item.answer, ctx)}
              typed={item.typed}
              grade={null}
            />
          ),
        }
      }
      case "guess": {
        const n = next("guess", item.lessonId)
        const total = countOf(list.items, "guess", item.lessonId)
        const ctx = { courseId: item.courseId, surface: "player" as const }
        const ids = Object.keys(item.options)
        return {
          ...base,
          label: `Guess ${n} of ${total}`,
          node: (
            <GuessLook
              prompt={renderContent(item.prompt, ctx)}
              ids={ids}
              options={Object.fromEntries(
                ids.map((id) => [id, renderContent(item.options[id], ctx)])
              )}
              picked={item.picked}
              correct={item.correct}
            />
          ),
        }
      }
      case "read": {
        const brief = list.briefs[item.briefKey]
        return {
          ...base,
          label: "Read",
          node: brief ? (
            <div className="flex flex-col gap-6">
              <LessonBrief brief={{ ...brief, guessPicks: item.guessPicks }} />
            </div>
          ) : null,
        }
      }
      case "recall-notes":
        return {
          ...base,
          label: "Recall",
          node: (
            <RecallNotesLook
              text={item.text}
              ticked={item.ticked}
              concepts={item.concepts}
            />
          ),
        }
      case "recall-exercise":
      case "checkpoint-exercise": {
        const n = next(
          item.kind,
          item.kind === "recall-exercise" ? item.lessonId : null
        )
        const total = countOf(
          list.items,
          item.kind,
          item.kind === "recall-exercise" ? item.lessonId : null
        )
        const shown = exerciseItem(item.courseId, item.item)
        return {
          ...base,
          label:
            item.kind === "recall-exercise"
              ? `Exercise ${n} of ${total}`
              : item.label,
          node: (
            <ExerciseLook
              item={shown}
              answered={answeredOf(shown.exercise, item)}
              brief={briefs[shown.briefKey] ?? null}
            />
          ),
        }
      }
      case "answers-note":
        return {
          ...base,
          label: "Answers",
          node: (
            <AnswersNoteLook question={item.keyQuestion} text={item.text} />
          ),
        }
    }
  })
}
