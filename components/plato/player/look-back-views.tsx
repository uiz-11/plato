"use client"

import { GRADE_LABEL } from "@/lib/engine/labels"
import type { Grade } from "@/lib/engine/types"

import {
  ExerciseCard,
  Options,
  type ExerciseAnswered,
  type ExerciseItem,
} from "./exercise"

// The read-only screens of a look-back (v1.3, wireframes A2–A8, J2): what the
// learner finished, as they finished it. Nothing here sends, grades or saves.

/** A review prompt or a warm-up: what they wrote, the answer, how they rated it. */
export function PromptLook({
  prompt,
  answer,
  typed,
  grade,
}: {
  prompt: React.ReactNode
  answer: React.ReactNode
  typed: string | null
  grade: Grade | null
}) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{prompt}</div>
      {typed ? (
        <section className="rounded-lg border border-dashed p-4 text-sm">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">
            You wrote
          </h3>
          <p className="whitespace-pre-wrap">{typed}</p>
        </section>
      ) : null}
      <section className="rounded-lg border p-4 text-sm">
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">
          Answer
        </h3>
        {answer}
      </section>
      {grade ? (
        <p className="text-sm">
          You said: <b>{GRADE_LABEL[grade]}</b>
        </p>
      ) : null}
    </div>
  )
}

/** A guess: the options with the pick and the right one marked. */
export function GuessLook({
  prompt,
  ids,
  options,
  picked,
  correct,
}: {
  prompt: React.ReactNode
  ids: string[]
  options: Record<string, React.ReactNode>
  picked: string
  correct: string
}) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{prompt}</div>
      <Options
        label="Options"
        ids={ids}
        nodes={options}
        value={picked}
        onChange={() => {}}
        marked={{ picked, correct }}
      />
    </div>
  )
}

/** An exercise as answered: the same card as the player, with no actions. */
export function ExerciseLook({
  item,
  answered,
  brief,
}: {
  item: ExerciseItem
  answered: ExerciseAnswered | null
  brief: React.ReactNode | null
}) {
  return (
    <ExerciseCard
      item={item}
      answered={answered}
      requeued={false}
      brief={brief}
      pending={false}
      onAnswer={() => {}}
      onNext={null}
    />
  )
}

/** The Recall notes and the points the learner ticked (A4). */
export function RecallNotesLook({
  text,
  ticked,
  concepts,
}: {
  text: string
  ticked: string[]
  concepts: { id: string; statement: string }[]
}) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <section className="rounded-lg border bg-muted/40 p-4 text-sm">
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">
          What you remembered
        </h3>
        <p className="whitespace-pre-wrap">{text}</p>
      </section>
      <ul aria-label="Points you covered" className="flex flex-col gap-2">
        {concepts.map((c) => (
          <li key={c.id} className="flex gap-3 text-sm">
            <span aria-hidden>{ticked.includes(c.id) ? "✓" : "○"}</span>
            <span>
              {c.statement}
              <span className="sr-only">
                {ticked.includes(c.id) ? ", covered" : ", not covered"}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A sticky note from step 5, under its key question. */
export function AnswersNoteLook({
  question,
  text,
}: {
  question: string
  text: string
}) {
  return (
    <div className="flex flex-1 flex-col gap-4">
      <p className="text-lg leading-relaxed font-medium">{question}</p>
      <section className="rounded-lg border bg-muted/40 p-4 text-sm">
        <p className="whitespace-pre-wrap">{text}</p>
      </section>
    </div>
  )
}
