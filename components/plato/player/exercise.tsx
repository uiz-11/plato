"use client"

import { useEffect, useId, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import type { Exercise } from "@/lib/content/schema"
import {
  RECALL_RATING_LABEL,
  REQUEUE_NOTE,
  resultLine,
  shortAnswerTickLine,
} from "@/lib/engine/labels"
import {
  canSubmitFill,
  explanationOpens,
  RECALL_RATINGS,
} from "@/lib/engine/marking"
import type {
  ExerciseResponse,
  MarkedAnswer,
  RecallRating,
} from "@/lib/engine/marking"
import type { ItemAnswer } from "@/lib/engine/player"
import type { Confidence } from "@/lib/engine/types"
import { cn } from "@/lib/utils"

import { ActionBar } from "./action-bar"
import { BriefSheet } from "./brief-sheet"
import { ConfidenceButtons } from "./confidence-buttons"
import { ignoreRepeat, notAShortcut, RATING_GUARD_MS } from "./recall-prompt"
import { useDraft, usePlayer, type DraftCopy } from "./runtime"

// One exercise (§9.3, WF-D2, WF-F1 to WF-F3): the four automatically marked
// types answer and submit with a confidence; a short answer is written, then
// marked by ticking its checklist, and all five end in the same `Feedback`.
// In Recall a short answer is rated once instead, with no feedback box
// (v1.4 D13).

/** An exercise's rendered fields, as React nodes from the server. */
export interface ExerciseNodes {
  prompt: React.ReactNode
  explanation: React.ReactNode
  scenario?: React.ReactNode
  options?: Record<string, React.ReactNode>
  sentences?: Record<string, React.ReactNode>
  fixes?: Record<string, React.ReactNode>
}

export interface ExerciseItem {
  /** The content with its answer key, so the client marks at once (§7.2). */
  exercise: Exercise
  nodes: ExerciseNodes
  /** The correction box of an affected exercise (v1.5 D36). */
  correction?: React.ReactNode
  /** Which of the unit's briefs "In the brief" opens. */
  briefKey: string
  /** A short answer's draft key (§8.4 Typed text). */
  draftKey?: string
}

export type ExerciseItemAnswer = Extract<ItemAnswer, { kind: "exercise" }>

/**
 * An answered exercise: what was given and how it was marked. `answer` is
 * null when a stored answer cannot be read back; the feedback then shows
 * the result without the picks, and Next still moves on.
 */
export interface ExerciseAnswered {
  answer: ExerciseItemAnswer | null
  marked: MarkedAnswer
}

/**
 * The local copy of a short answer's check (§9.3): it was submitted, and
 * which checklist points are ticked, so a reload returns to the checklist as
 * it was. The text itself is the draft.
 */
const checkKey = (draftKey: string) => `plato:short-check:${draftKey}`

function readCheck(draftKey: string): number[] | null {
  try {
    const raw = localStorage.getItem(checkKey(draftKey))
    if (raw === null) return null
    const v = JSON.parse(raw) as { ticked?: unknown }
    return Array.isArray(v.ticked)
      ? v.ticked.filter((i): i is number => Number.isInteger(i))
      : []
  } catch {
    return null
  }
}

function writeCheck(draftKey: string, ticked: number[] | null): void {
  try {
    if (ticked === null) localStorage.removeItem(checkKey(draftKey))
    else localStorage.setItem(checkKey(draftKey), JSON.stringify({ ticked }))
  } catch {
    // No storage: a reload shows the text box with the draft.
  }
}

/**
 * An exercise as it is answered or read. One a correction affects shows the
 * wireframes' line and the correction's box above its prompt, answered or not
 * (v1.5 D36, A6).
 */
export function ExerciseCard(props: React.ComponentProps<typeof ExerciseBody>) {
  const { item } = props
  if (!item.correction) return <ExerciseBody {...props} />
  return (
    <div className="flex flex-1 flex-col gap-4">
      <p data-slot="affected-line" className="text-sm text-muted-foreground">
        A correction affects this exercise, so it doesn&rsquo;t count toward
        your progress.
      </p>
      {item.correction}
      <ExerciseBody {...props} />
    </div>
  )
}

function ExerciseBody({
  item,
  answered,
  requeued,
  brief,
  draftKey,
  draft,
  pending,
  onAnswer,
  onNext,
  rated = false,
}: {
  item: ExerciseItem
  answered: ExerciseAnswered | null
  /** A wrong *Sure* whose retry is queued: the feedback says so. */
  requeued: boolean
  brief: React.ReactNode | null
  /** A short answer's draft key and the server's copy (§8.4). */
  draftKey?: string
  draft?: DraftCopy | null
  pending: boolean
  /**
   * Records the answer. A short answer is recorded with **Next**, so it
   * moves on too (`next`); `onSent` runs once the server has it.
   */
  onAnswer: (
    answer: ExerciseItemAnswer,
    opts?: { next?: boolean; onSent?: () => void }
  ) => void
  /** Null in a look-back: the answered exercise is shown read-only. */
  onNext: (() => void) | null
  /** Recall's exercises: a short answer is rated once (v1.4 D13). */
  rated?: boolean
}) {
  const { exercise } = item
  if (exercise.type === "short" && onNext === null) {
    return (
      <ShortRead
        exercise={exercise}
        nodes={item.nodes}
        answered={answered}
        brief={brief}
      />
    )
  }
  if (exercise.type === "short") {
    if (!draftKey) throw new Error("A short answer needs a draft key")
    if (rated)
      return (
        <RatedShortAnswer
          exercise={exercise}
          nodes={item.nodes}
          answered={answered}
          brief={brief}
          draftKey={draftKey}
          draft={draft ?? null}
          pending={pending}
          onAnswer={onAnswer}
          onNext={onNext ?? (() => {})}
        />
      )
    return (
      <ShortAnswer
        exercise={exercise}
        nodes={item.nodes}
        answered={answered}
        brief={brief}
        draftKey={draftKey}
        draft={draft ?? null}
        pending={pending}
        onAnswer={onAnswer}
        onNext={onNext ?? (() => {})}
      />
    )
  }
  const card = (
    <AutoExercise
      exercise={exercise}
      nodes={item.nodes}
      answered={answered}
      requeued={requeued}
      brief={brief}
      pending={pending}
      onAnswer={onAnswer}
      onNext={onNext}
    />
  )
  if (!exercise.unresolved || item.correction) return card
  return (
    <div className="flex flex-1 flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        This question&rsquo;s answer may be ambiguous, so it doesn&rsquo;t count
        toward your progress.
      </p>
      {card}
    </div>
  )
}

// --- Automatically marked ---------------------------------------------------

type AutoType = Exclude<Exercise, { type: "short" }>

function AutoExercise({
  exercise,
  nodes,
  answered,
  requeued,
  brief,
  pending,
  onAnswer,
  onNext,
}: {
  exercise: AutoType
  nodes: ExerciseNodes
  answered: ExerciseAnswered | null
  requeued: boolean
  brief: React.ReactNode | null
  pending: boolean
  onAnswer: (answer: ExerciseItemAnswer) => void
  onNext: (() => void) | null
}) {
  const given = answered?.answer?.response
  const [optionId, setOptionId] = useState(
    given && "optionId" in given ? given.optionId : ""
  )
  const [sentenceId, setSentenceId] = useState(
    given?.type === "spot" ? given.sentenceId : ""
  )
  const [fixId, setFixId] = useState(given?.type === "spot" ? given.fixId : "")
  const [text, setText] = useState(given?.type === "fill" ? given.text : "")
  // Focus moves to the result after a submit, not on a reload (WF-J).
  const [justAnswered, setJustAnswered] = useState(false)

  const response = (): ExerciseResponse | null => {
    switch (exercise.type) {
      case "mc":
      case "scenario":
        return optionId ? { type: exercise.type, optionId } : null
      case "fill":
        return canSubmitFill(text) ? { type: "fill", text } : null
      case "spot":
        return sentenceId && fixId ? { type: "spot", sentenceId, fixId } : null
    }
  }
  const ready = response() !== null

  const submit = (confidence: Confidence) => {
    const r = response()
    if (!r || answered || pending) return
    setJustAnswered(true)
    onAnswer({ kind: "exercise", response: r, confidence })
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      {exercise.type === "scenario" && nodes.scenario ? (
        <div className="rounded-lg border bg-muted/40 p-4 text-sm leading-relaxed">
          {nodes.scenario}
        </div>
      ) : null}
      {exercise.type === "spot" ? (
        <div className="text-sm font-medium text-muted-foreground">
          {nodes.prompt}
        </div>
      ) : (
        <div className="text-lg leading-relaxed font-medium">
          {nodes.prompt}
        </div>
      )}

      {exercise.type === "mc" || exercise.type === "scenario" ? (
        <Options
          label="Options"
          ids={exercise.options.map((o) => o.id)}
          nodes={nodes.options ?? {}}
          value={optionId}
          onChange={setOptionId}
          marked={
            answered ? { picked: optionId, correct: exercise.correct } : null
          }
        />
      ) : null}

      {exercise.type === "fill" ? (
        <FillAnswer
          value={text}
          onChange={setText}
          marked={
            answered
              ? {
                  correct: answered.marked.correct === true,
                  answer: exercise.accepted[0],
                }
              : null
          }
        />
      ) : null}

      {exercise.type === "spot" ? (
        <>
          <Options
            label="Part 1 · Which sentence is wrong?"
            showLabel
            ids={exercise.sentences.map((o) => o.id)}
            nodes={nodes.sentences ?? {}}
            value={sentenceId}
            onChange={setSentenceId}
            marked={
              answered ? { picked: sentenceId, correct: exercise.faulty } : null
            }
          />
          <Options
            label="Part 2 · Pick the fix"
            showLabel
            ids={exercise.fixes.map((o) => o.id)}
            nodes={nodes.fixes ?? {}}
            value={fixId}
            onChange={setFixId}
            marked={
              answered ? { picked: fixId, correct: exercise.correctFix } : null
            }
          />
        </>
      ) : null}

      {answered ? (
        <Feedback
          result={resultLine(
            answered.marked.correct === true,
            answered.marked.confidence ?? "sure"
          )}
          note={requeued ? REQUEUE_NOTE : null}
          explanation={nodes.explanation}
          explanationOpen={explanationOpens(answered.marked)}
          anchor={exercise.anchor}
          brief={brief}
          focus={justAnswered}
          pending={pending}
          onNext={onNext}
        />
      ) : (
        <ActionBar>
          <ConfidenceButtons disabled={!ready || pending} onPick={submit} />
        </ActionBar>
      )}
    </div>
  )
}

/**
 * An option list: a `RadioGroup` before answering (arrow keys, WF-J), then
 * the same options with the pick and the correct one marked by a symbol and
 * text as well as style (§9.1 Feedback). Guess first uses it unmarked.
 */
export function Options({
  label,
  showLabel = false,
  ids,
  nodes,
  value,
  onChange,
  marked,
}: {
  label: string
  showLabel?: boolean
  ids: string[]
  nodes: Record<string, React.ReactNode>
  value: string
  onChange: (id: string) => void
  marked: { picked: string; correct: string } | null
}) {
  const id = useId()
  const heading = showLabel ? (
    <h3 id={id} className="text-sm font-medium">
      {label}
    </h3>
  ) : null
  const named = showLabel ? { "aria-labelledby": id } : { "aria-label": label }

  if (marked) {
    return (
      <div className="flex flex-col gap-2">
        {heading}
        <ul {...named} className="flex flex-col gap-2">
          {ids.map((optionId) => {
            const right = optionId === marked.correct
            const picked = optionId === marked.picked
            const tag = picked
              ? right
                ? "Your answer · correct"
                : "Your answer"
              : right
                ? "Correct"
                : null
            return (
              <li
                key={optionId}
                data-correct={right || undefined}
                data-picked={picked || undefined}
                className={cn(
                  "flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm",
                  right && "border-foreground",
                  picked && !right && "border-dashed",
                  !right && !picked && "text-muted-foreground"
                )}
              >
                <span aria-hidden="true" className="w-4 shrink-0">
                  {right ? "✓" : picked ? "✗" : ""}
                </span>
                <span className="flex-1">{nodes[optionId]}</span>
                {tag ? (
                  <span className="text-xs whitespace-nowrap text-muted-foreground">
                    {tag}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {heading}
      <RadioGroup
        {...named}
        value={value}
        onValueChange={(v) => onChange(String(v))}
        className="gap-2"
      >
        {ids.map((optionId) => (
          <label
            key={optionId}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-data-checked:border-foreground"
          >
            <RadioGroupItem value={optionId} className="mt-0.5" />
            <span className="flex-1">{nodes[optionId]}</span>
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}

function FillAnswer({
  value,
  onChange,
  marked,
}: {
  value: string
  onChange: (text: string) => void
  marked: { correct: boolean; answer: string } | null
}) {
  if (marked) {
    return (
      <ul aria-label="Your answer" className="flex flex-col gap-2 text-sm">
        {/* Empty only when a stored answer could not be read back. */}
        {value === "" ? null : (
          <li
            data-correct={marked.correct || undefined}
            data-picked
            className={cn(
              "flex items-start gap-3 rounded-lg border px-3 py-2.5",
              marked.correct ? "border-foreground" : "border-dashed"
            )}
          >
            <span aria-hidden="true" className="w-4 shrink-0">
              {marked.correct ? "✓" : "✗"}
            </span>
            <span className="flex-1 whitespace-pre-wrap">{value}</span>
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              {marked.correct ? "Your answer · correct" : "Your answer"}
            </span>
          </li>
        )}
        {marked.correct ? null : (
          <li
            data-correct
            className="flex items-start gap-3 rounded-lg border border-foreground px-3 py-2.5"
          >
            <span aria-hidden="true" className="w-4 shrink-0">
              ✓
            </span>
            <span className="flex-1">{marked.answer}</span>
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              Correct
            </span>
          </li>
        )}
      </ul>
    )
  }
  return (
    <Input
      aria-label="Type the missing word"
      placeholder="Type the missing word"
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-11 md:max-w-sm"
    />
  )
}

// --- Short answer -----------------------------------------------------------

/** About 25 words (spec F5): the counter warns past this. */
const SHORT_ANSWER_WORDS = 25

const wordCount = (text: string) =>
  text.trim() === "" ? 0 : text.trim().split(/\s+/).length

function ShortAnswer({
  exercise,
  nodes,
  answered,
  brief,
  draftKey,
  draft,
  pending,
  onAnswer,
  onNext,
}: {
  exercise: Extract<Exercise, { type: "short" }>
  nodes: ExerciseNodes
  answered: ExerciseAnswered | null
  brief: React.ReactNode | null
  draftKey: string
  draft: DraftCopy | null
  pending: boolean
  onAnswer: (
    answer: ExerciseItemAnswer,
    opts?: { next?: boolean; onSent?: () => void }
  ) => void
  onNext: () => void
}) {
  const player = usePlayer()
  const { text, change, blur, submit, forget } = useDraft(draftKey, draft)
  const stored = tickedResponse(answered)
  const [submitted, setSubmitted] = useState(answered !== null)
  const [ticked, setTicked] = useState<number[]>(stored?.ticked ?? [])
  const [justSubmitted, setJustSubmitted] = useState(false)
  const id = useId()
  const wrote = useRef<HTMLHeadingElement>(null)

  // A reload after Submit returns to the checklist as it was (§9.3): the
  // text is still a draft, and the local check copy holds the ticks. Once
  // the server has the answer, both local copies are left over: drop them.
  useEffect(() => {
    if (answered) {
      writeCheck(draftKey, null)
      forget()
      return
    }
    const check = readCheck(draftKey)
    if (check === null) return
    // Read after hydration: localStorage is not readable on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSubmitted(true)
    setTicked(check.filter((i) => i >= 0 && i < exercise.checklist.length))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey])

  // After Submit, focus goes to what was written, then the sample and the
  // checklist in reading order: the feedback comes after the ticks (WF-J).
  useEffect(() => {
    if (justSubmitted) wrote.current?.focus()
  }, [justSubmitted])

  const total = exercise.checklist.length
  // An answer read back without its ticks shows no count.
  const line =
    answered && !stored ? null : shortAnswerTickLine(ticked.length, total)

  if (!submitted) {
    return (
      <ShortWrite
        prompt={nodes.prompt}
        text={text}
        change={change}
        blur={blur}
        pending={pending}
        onSubmit={() => {
          writeCheck(draftKey, [])
          // The text stays a draft until Next; the server gets it now.
          blur()
          setJustSubmitted(true)
          setSubmitted(true)
        }}
      />
    )
  }

  const given = answered?.answer?.response
  const savedText =
    given?.type === "short" && "unrated" in given ? given.text : undefined
  const written = stored?.text ?? savedText ?? text
  const toggle = (i: number, on: boolean) => {
    const next = on
      ? exercise.checklist
          .map((_, j) => j)
          .filter((j) => j === i || ticked.includes(j))
      : ticked.filter((j) => j !== i)
    setTicked(next)
    writeCheck(draftKey, next)
    player.announce(shortAnswerTickLine(next.length, total))
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{nodes.prompt}</div>
      <div className="grid gap-3 md:grid-cols-2">
        <section className="rounded-lg border p-4 text-sm">
          <h3
            ref={wrote}
            tabIndex={-1}
            className="mb-1 text-xs font-medium text-muted-foreground outline-none"
          >
            You wrote
          </h3>
          <p className="whitespace-pre-wrap">{written}</p>
        </section>
        <section className="rounded-lg border bg-muted/40 p-4 text-sm">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">
            Sample answer
          </h3>
          <p>{exercise.sample}</p>
        </section>
      </div>
      <div className="flex flex-col gap-2">
        <h3 id={`${id}-ticks`} className="text-sm font-medium">
          Tick what you covered
        </h3>
        <ul aria-labelledby={`${id}-ticks`} className="flex flex-col gap-2">
          {exercise.checklist.map((point, i) => (
            <li key={i}>
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={ticked.includes(i)}
                  disabled={answered !== null}
                  onCheckedChange={(on) => toggle(i, on === true)}
                />
                <span>{point}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <Feedback
        result={null}
        explanation={nodes.explanation}
        explanationOpen
        anchor={exercise.anchor}
        brief={brief}
        focus={false}
        footer={line}
        pending={pending}
        onNext={() => {
          if (answered) return onNext()
          submit()
          // Dropped now, not once sent: if the server refuses the answer,
          // nothing would clear it later.
          writeCheck(draftKey, null)
          onAnswer(
            {
              kind: "exercise",
              response: { type: "short", text: written, ticked },
              confidence: null,
            },
            { next: true, onSent: forget }
          )
        }}
      />
    </div>
  )
}

/** A short answer's response with ticks, or null (rated, or unreadable). */
function tickedResponse(answered: ExerciseAnswered | null) {
  const given = answered?.answer?.response
  return given?.type === "short" && "ticked" in given ? given : null
}

/** A short answer's response with a rating, or null (v1.4 D12). */
function ratedResponse(answered: ExerciseAnswered | null) {
  const given = answered?.answer?.response
  return given?.type === "short" && "rating" in given ? given : null
}

/** A short answer before **Submit**: the write box and its word count. */
function ShortWrite({
  prompt,
  text,
  change,
  blur,
  pending,
  onSubmit,
}: {
  prompt: React.ReactNode
  text: string
  change: (text: string) => void
  blur: () => void
  pending: boolean
  onSubmit: () => void
}) {
  const id = useId()
  const words = wordCount(text)
  return (
    <div className="flex flex-1 flex-col gap-6">
      <h3 id={id} className="text-lg leading-relaxed font-medium">
        {prompt}
      </h3>
      <div className="flex flex-col gap-1.5">
        <Textarea
          aria-labelledby={id}
          aria-describedby={`${id}-count`}
          value={text}
          onChange={(e) => change(e.target.value)}
          onBlur={blur}
          className="min-h-24"
        />
        <p
          id={`${id}-count`}
          className={cn(
            "text-xs text-muted-foreground",
            words > SHORT_ANSWER_WORDS && "text-foreground"
          )}
        >
          {words > SHORT_ANSWER_WORDS
            ? `${words} words · aim for ${SHORT_ANSWER_WORDS} or fewer`
            : `${words} of about ${SHORT_ANSWER_WORDS} words`}
        </p>
      </div>
      <ActionBar>
        <Button
          size="lg"
          className="min-h-11 w-full md:w-auto"
          disabled={text.trim() === "" || pending}
          onClick={onSubmit}
        >
          Submit
        </Button>
      </ActionBar>
    </div>
  )
}

/**
 * What was written above the sample answer, at full width (A3, A4). `wrote`
 * takes focus after **Submit**.
 */
function StackedAnswers({
  text,
  sample,
  wrote,
}: {
  text: string
  sample: string
  wrote?: React.Ref<HTMLHeadingElement>
}) {
  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-lg border border-dashed p-4 text-sm">
        <h3
          ref={wrote}
          tabIndex={wrote ? -1 : undefined}
          className="mb-1 text-xs font-medium text-muted-foreground outline-none"
        >
          You wrote
        </h3>
        <p className="whitespace-pre-wrap">{text}</p>
      </section>
      <section className="rounded-lg border bg-muted/40 p-4 text-sm">
        <h3 className="mb-1 text-xs font-medium text-muted-foreground">
          Sample answer
        </h3>
        <p>{sample}</p>
      </section>
    </div>
  )
}

/** **In the brief** alone, with no feedback box (A3 note 3). */
function BriefLink({
  anchor,
  brief,
}: {
  anchor: string
  brief: React.ReactNode | null
}) {
  const [sheet, setSheet] = useState(false)
  if (!brief) return null
  return (
    <div>
      <Button
        variant="link"
        className="h-auto min-h-11 px-0 md:min-h-0"
        onClick={() => setSheet(true)}
      >
        In the brief
      </Button>
      <BriefSheet open={sheet} onOpenChange={setSheet} anchor={anchor}>
        {brief}
      </BriefSheet>
    </div>
  )
}

/**
 * A Recall short answer (FR-004, v1.4 D13, D14): written and submitted as
 * any short answer, then shown with the sample answer and **In the brief**,
 * and rated once in the footer. A rating sends the answer and moves on.
 */
function RatedShortAnswer({
  exercise,
  nodes,
  answered,
  brief,
  draftKey,
  draft,
  pending,
  onAnswer,
  onNext,
}: {
  exercise: Extract<Exercise, { type: "short" }>
  nodes: ExerciseNodes
  answered: ExerciseAnswered | null
  brief: React.ReactNode | null
  draftKey: string
  draft: DraftCopy | null
  pending: boolean
  onAnswer: (
    answer: ExerciseItemAnswer,
    opts?: { next?: boolean; onSent?: () => void }
  ) => void
  onNext: () => void
}) {
  const { text, change, blur, submit, forget } = useDraft(draftKey, draft)
  const stored = ratedResponse(answered)
  const [submitted, setSubmitted] = useState(answered !== null)
  const [justSubmitted, setJustSubmitted] = useState(false)
  const [guarded, setGuarded] = useState(false)
  const ratingId = useId()
  const wrote = useRef<HTMLHeadingElement>(null)

  // A reload after Submit returns to the rating: any local check copy, with
  // or without ticks from before v1.4, means it was submitted (D14).
  useEffect(() => {
    if (answered) {
      writeCheck(draftKey, null)
      forget()
      return
    }
    if (readCheck(draftKey) === null) return
    // Read after hydration: localStorage is not readable on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSubmitted(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey])

  useEffect(() => {
    if (!justSubmitted) return
    wrote.current?.focus()
    const id = setTimeout(() => setGuarded(false), RATING_GUARD_MS)
    return () => clearTimeout(id)
  }, [justSubmitted])

  const written = stored?.text ?? text
  // A short answer a correction affects is not rated: **Next** stores the text
  // (v1.5 D37, A7).
  const unrated = Boolean(exercise.affectedAt)
  const rating = submitted && !answered && !unrated
  const finish = () => {
    if (pending) return
    submit()
    writeCheck(draftKey, null)
    onAnswer(
      {
        kind: "exercise",
        response: { type: "short", text: written, unrated: true },
        confidence: null,
      },
      { next: true, onSent: forget }
    )
  }
  const rate = (r: RecallRating) => {
    if (guarded || pending) return
    submit()
    // Dropped now, not once sent, as Next does for a ticked answer.
    writeCheck(draftKey, null)
    onAnswer(
      {
        kind: "exercise",
        response: { type: "short", text: written, rating: r },
        confidence: null,
      },
      { next: true, onSent: forget }
    )
  }

  useEffect(() => {
    if (!rating || pending || guarded) return
    const onKey = (e: KeyboardEvent) => {
      if (notAShortcut(e)) return
      const r = RECALL_RATINGS[Number(e.key) - 1]
      if (r && ["1", "2", "3"].includes(e.key)) {
        e.preventDefault()
        rate(r)
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rating, pending, guarded, written])

  if (!submitted) {
    return (
      <ShortWrite
        prompt={nodes.prompt}
        text={text}
        change={change}
        blur={blur}
        pending={pending}
        onSubmit={() => {
          writeCheck(draftKey, [])
          // The text stays a draft until it is rated.
          blur()
          setGuarded(true)
          setJustSubmitted(true)
          setSubmitted(true)
        }}
      />
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{nodes.prompt}</div>
      <StackedAnswers text={written} sample={exercise.sample} wrote={wrote} />
      <BriefLink anchor={exercise.anchor} brief={brief} />
      <ActionBar
        previousBelow={rating}
        className="flex flex-col gap-3 md:items-end"
      >
        {rating ? (
          <div
            role="group"
            aria-labelledby={ratingId}
            data-ready={!guarded}
            className="flex flex-col gap-2"
          >
            <p id={ratingId} className="text-sm font-medium">
              Your answer was
            </p>
            <div className="grid grid-cols-3 gap-2">
              {RECALL_RATINGS.map((r, i) => (
                <Button
                  key={r}
                  variant="outline"
                  size="lg"
                  disabled={pending}
                  className="min-h-11"
                  onKeyDown={ignoreRepeat}
                  onClick={() => rate(r)}
                  aria-keyshortcuts={String(i + 1)}
                >
                  {RECALL_RATING_LABEL[r]}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {stored ? (
              <p className="text-sm text-muted-foreground">
                You said: <b>{RECALL_RATING_LABEL[stored.rating]}</b>
              </p>
            ) : null}
            <Button
              size="lg"
              disabled={pending}
              className="min-h-11 w-full md:w-auto"
              onKeyDown={ignoreRepeat}
              onClick={submitted && !answered && unrated ? finish : onNext}
            >
              Next
            </Button>
          </div>
        )}
      </ActionBar>
    </div>
  )
}

/** A short answer as it was finished, read-only (v1.3 look-back, FR-002). */
function ShortRead({
  exercise,
  nodes,
  answered,
  brief,
}: {
  exercise: Extract<Exercise, { type: "short" }>
  nodes: ExerciseNodes
  answered: ExerciseAnswered | null
  brief: React.ReactNode | null
}) {
  // A rated Recall answer: no checklist and no explanation (v1.4 D15).
  const rated = ratedResponse(answered)
  if (rated) {
    return (
      <div className="flex flex-1 flex-col gap-6">
        <div className="text-lg leading-relaxed font-medium">
          {nodes.prompt}
        </div>
        <StackedAnswers text={rated.text} sample={exercise.sample} />
        <BriefLink anchor={exercise.anchor} brief={brief} />
        <p className="text-sm text-muted-foreground">
          You said: <b>{RECALL_RATING_LABEL[rated.rating]}</b>
        </p>
      </div>
    )
  }
  // A short answer a correction affected: the text and the sample, no
  // rating (v1.5 D37).
  const given = answered?.answer?.response
  if (given?.type === "short" && "unrated" in given) {
    return (
      <div className="flex flex-1 flex-col gap-6">
        <div className="text-lg leading-relaxed font-medium">
          {nodes.prompt}
        </div>
        <StackedAnswers text={given.text} sample={exercise.sample} />
        <BriefLink anchor={exercise.anchor} brief={brief} />
      </div>
    )
  }
  const stored = tickedResponse(answered)
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{nodes.prompt}</div>
      <div className="flex flex-col gap-3">
        <section className="rounded-lg border border-dashed p-4 text-sm">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">
            You wrote
          </h3>
          <p className="whitespace-pre-wrap">{stored?.text ?? ""}</p>
        </section>
        <section className="rounded-lg border bg-muted/40 p-4 text-sm">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">
            Sample answer
          </h3>
          <p>{exercise.sample}</p>
        </section>
      </div>
      <ul aria-label="What you covered" className="flex flex-col gap-2">
        {exercise.checklist.map((point, i) => (
          <li key={i} className="flex min-h-11 items-start gap-3 text-sm">
            <Checkbox
              className="mt-0.5"
              checked={stored?.ticked.includes(i) ?? false}
              disabled
            />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      <Feedback
        result={null}
        explanation={nodes.explanation}
        explanationOpen
        anchor={exercise.anchor}
        brief={brief}
        focus={false}
        pending={false}
        onNext={null}
      />
    </div>
  )
}

// --- Feedback ---------------------------------------------------------------

/**
 * After an answer (§9.1, WF-F1 to WF-F3): the result line, the explanation
 * (open, or behind "Why?" after a correct *Sure*), "In the brief", and Next.
 * Focus moves to the result after a submit, and the result is announced.
 */
export function Feedback({
  result,
  note = null,
  explanation,
  explanationOpen,
  anchor,
  brief,
  focus,
  footer,
  pending,
  onNext,
}: {
  result: string | null
  note?: string | null
  explanation: React.ReactNode
  explanationOpen: boolean
  anchor: string
  brief: React.ReactNode | null
  /** Move focus here: true right after a submit, false on a reload. */
  focus: boolean
  /** Beside Next, e.g. a short answer's tick line. */
  footer?: React.ReactNode
  pending: boolean
  /** Null in a look-back (v1.3 D41): the footer there has no Next of its own. */
  onNext: (() => void) | null
}) {
  const player = usePlayer()
  const [why, setWhy] = useState(explanationOpen)
  const [sheet, setSheet] = useState(false)
  const first = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!focus) return
    first.current?.focus()
    if (result) player.announce(note ? `${result}. ${note}` : result)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <section
        aria-label="Feedback"
        className="flex flex-col gap-3 rounded-lg border p-4 text-sm leading-relaxed"
      >
        <div
          ref={first}
          tabIndex={-1}
          className="flex flex-col gap-1 outline-none"
        >
          {result ? <p className="font-medium">{result}</p> : null}
          {note ? <p className="text-muted-foreground">{note}</p> : null}
          {why ? <div className="[&_p]:my-0">{explanation}</div> : null}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {why ? null : (
            <Button
              variant="link"
              className="h-auto min-h-11 px-0 md:min-h-0"
              onClick={() => setWhy(true)}
            >
              Why?
            </Button>
          )}
          {brief ? (
            <Button
              variant="link"
              className="h-auto min-h-11 px-0 md:min-h-0"
              onClick={() => setSheet(true)}
            >
              In the brief
            </Button>
          ) : null}
        </div>
      </section>
      {onNext ? (
        <ActionBar className="flex items-center justify-between gap-3">
          {footer ? (
            <span className="text-sm text-muted-foreground">{footer}</span>
          ) : (
            <span />
          )}
          <Button
            size="lg"
            disabled={pending}
            className="min-h-11 flex-1 md:flex-none"
            onClick={onNext}
          >
            Next
          </Button>
        </ActionBar>
      ) : null}
      {brief ? (
        <BriefSheet open={sheet} onOpenChange={setSheet} anchor={anchor}>
          {brief}
        </BriefSheet>
      ) : null}
    </>
  )
}
