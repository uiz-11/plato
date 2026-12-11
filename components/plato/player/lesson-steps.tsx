"use client"

import { useEffect, useId, useRef, useState, useTransition } from "react"

import { Button } from "@/components/ui/button"
import { guessItemLabel, warmupItemLabel } from "@/lib/engine/labels"
import {
  recallQuestionText,
  timeLeft,
  type RecallAnswer,
} from "@/lib/engine/player"
import type {
  LessonPosition,
  SessionKind,
  SessionPosition,
} from "@/lib/engine/types"

import { ActionBar, PreviousButton } from "./action-bar"
import { Options } from "./exercise"
import type { DraftCopy } from "./logic"
import { ReadPlaceProvider, useReadPlace } from "./read-place"
import type { DraftView } from "@/lib/dal/player"

import { inAnswerBox, RecallPrompt, type BoxAnswer } from "./recall-prompt"
import { PickingUp } from "./recall-unit"
import { usePlayer, useReportPosition } from "./runtime"
import { TimeUpRow } from "./time-up"

// The lesson steps before Recall (§9.3, WF-E1 to WF-E3). Each is one unit:
// the client moves through its items locally, and the step's last action
// ends the unit, so the next step arrives with the answer (§8.4).

/** Focuses the item heading and announces it when the item changes (WF-J). */
function useItemHeading(index: number, label: string) {
  const player = usePlayer()
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    // On desktop a prompt's answer box has just taken focus (v1.3 D63).
    if (!inAnswerBox()) heading.current?.focus()
    player.announce(label)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])
  return heading
}

function ItemLabel({
  heading,
  children,
}: {
  heading: React.RefObject<HTMLHeadingElement | null>
  children: string
}) {
  return (
    <h2
      ref={heading}
      tabIndex={-1}
      className="text-xs font-medium text-muted-foreground outline-none"
    >
      {children}
    </h2>
  )
}

/**
 * Warm up (WF-E1): the source lesson's prompts. Think, **Show answer**, then
 * **Next**. Nothing is rated, so the schedule is left alone (spec F4).
 */
export function WarmupUnit({
  lessonId,
  pickingUp,
  sourceNumber,
  prompts,
  index: startIndex,
  drafts,
  answeredAt,
}: {
  lessonId: string
  pickingUp: boolean
  sourceNumber: number
  /** Each prompt with its answer box's draft key (v1.3 D59). */
  prompts: {
    prompt: React.ReactNode
    answer: React.ReactNode
    draftKey: string
  }[]
  index: number
  /** The answer boxes' saved drafts, by draft key (v1.3 D59). */
  drafts: Record<string, DraftView>
  /** When each box's item was last answered, by draft key (v1.3 D60). */
  answeredAt: Record<string, number>
}) {
  const player = usePlayer()
  const [index, setIndex] = useState(startIndex)
  const [pending, startTransition] = useTransition()
  const label = warmupItemLabel(index, prompts.length, sourceNumber)
  const heading = useItemHeading(index, label)
  const session: SessionPosition = { unit: "lesson", lessonId }
  const lesson: LessonPosition = { step: "warmup", index }
  useReportPosition({ session, lesson })
  const item = prompts[index]
  if (!item) return null

  const next = ({ typed, onSent }: BoxAnswer) => {
    const event = { kind: "warmup-next", typed } as const
    if (index + 1 < prompts.length) {
      player.send(event, { session, lesson }, { onSent })
      setIndex(index + 1)
    } else {
      startTransition(async () => {
        if (await player.finish(event, { session, lesson })) onSent()
      })
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      {pickingUp && index === startIndex ? <PickingUp /> : null}
      <ItemLabel heading={heading}>{label}</ItemLabel>
      <RecallPrompt
        // Each prompt starts unrevealed.
        key={index}
        prompt={item.prompt}
        answer={item.answer}
        mode="next"
        pending={pending || player.busy}
        draftKey={item.draftKey}
        draft={drafts[item.draftKey] ?? null}
        answeredAt={answeredAt[item.draftKey] ?? null}
        onNext={next}
      />
    </div>
  )
}

/**
 * Guess first (WF-E2): the options as a radio group and **Lock in guess**,
 * disabled until one is picked. No confidence and no feedback: the brief
 * reveals the answer (§9.3).
 */
export function GuessUnit({
  lessonId,
  pickingUp,
  guesses,
  index: startIndex,
}: {
  lessonId: string
  pickingUp: boolean
  guesses: {
    id: string
    prompt: React.ReactNode
    options: { id: string; text: React.ReactNode }[]
  }[]
  index: number
}) {
  const player = usePlayer()
  const [index, setIndex] = useState(startIndex)
  const [picked, setPicked] = useState("")
  const [pending, startTransition] = useTransition()
  const label = guessItemLabel(index, guesses.length)
  const heading = useItemHeading(index, label)
  const session: SessionPosition = { unit: "lesson", lessonId }
  const lesson: LessonPosition = { step: "guess", index }
  useReportPosition({ session, lesson })
  const guess = guesses[index]
  if (!guess) return null

  const lock = () => {
    if (!picked) return
    const event = { kind: "guess-lock", optionId: picked } as const
    if (index + 1 < guesses.length) {
      player.send(event, { session, lesson })
      setPicked("")
      setIndex(index + 1)
    } else {
      startTransition(async () => {
        await player.finish(event, { session, lesson })
      })
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      {pickingUp && index === startIndex ? <PickingUp /> : null}
      <ItemLabel heading={heading}>{label}</ItemLabel>
      <div className="text-lg leading-relaxed font-medium">{guess.prompt}</div>
      <Options
        key={guess.id}
        label="Your guess"
        ids={guess.options.map((o) => o.id)}
        nodes={Object.fromEntries(guess.options.map((o) => [o.id, o.text]))}
        value={picked}
        onChange={setPicked}
        marked={null}
      />
      <ActionBar>
        <Button
          size="lg"
          className="min-h-11 w-full md:w-auto"
          disabled={!picked || pending || player.busy}
          onClick={lock}
        >
          Lock in guess
        </Button>
      </ActionBar>
    </div>
  )
}

/**
 * Read (WF-E3, WF-I2): "~7 min read", the brief with "Why this matters"
 * under its heading and the learner's guesses revealed, then "Beyond this
 * lesson", then **Done reading**. When the server finds Recall does not fit,
 * the Recall question takes the screen until it is answered (v1.3 D28).
 */
export function ReadUnit({
  lessonId,
  pickingUp,
  readMinutes,
  kind,
  minutes,
  placeKey,
  place,
  children,
}: {
  lessonId: string
  pickingUp: boolean
  readMinutes: number
  kind: SessionKind
  minutes: number
  /** The section reached, saved as a draft (D22). */
  placeKey: string
  place: DraftCopy | null
  /** The brief and Beyond, rendered on the server. */
  children: React.ReactNode
}) {
  const player = usePlayer()
  const [pending, startTransition] = useTransition()
  const [question, setQuestion] = useState<string | null>(null)
  const session: SessionPosition = { unit: "lesson", lessonId }
  const lesson: LessonPosition = { step: "read" }
  useReportPosition({ session, lesson })
  const article = useRef<HTMLElement>(null)
  const readPlace = useReadPlace(placeKey, place, article)
  const { resumeAt, fromStart, forget } = readPlace

  const done = (recall?: RecallAnswer) =>
    startTransition(async () => {
      readPlace.done()
      let asked = false
      const applied = await player.finish(
        recall ? { kind: "read-done", recall } : { kind: "read-done" },
        { session, lesson },
        {
          // Worded once, from the time the header shows now that it has
          // taken the server's (v1.3 D31).
          onAsk: (ask) => {
            asked = true
            setQuestion(
              recallQuestionText(
                ask.recallSeconds,
                timeLeft(kind, minutes, player.activeMs())
              )
            )
          },
        }
      )
      if (applied) forget()
      // While the question shows, the brief is gone from the page: saving
      // the place now would save "nothing reached". The saved place stays
      // for a reload (D22, D29).
      else if (!asked) readPlace.undone()
    })

  if (question)
    return (
      <RecallQuestion
        lessonId={lessonId}
        text={question}
        disabled={pending || player.busy}
        onAnswer={done}
      />
    )
  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Resuming at a section, the line sits above it instead (D24). */}
      {pickingUp && !resumeAt ? <PickingUp /> : null}
      <p className="text-xs text-muted-foreground">~{readMinutes} min read</p>
      <ReadPlaceProvider value={{ resumeAt, fromStart }}>
        <article ref={article} className="min-w-0">
          {children}
        </article>
      </ReadPlaceProvider>
      {/* Not pinned: §9 Phone pins the submit, confidence and Next buttons,
          and a pinned Done reading would cover the brief and end Read on a
          stray tap. */}
      <div className="mt-2 flex items-center gap-2">
        <PreviousButton />
        <TimeUpRow>
          <Button
            size="lg"
            className="min-h-11 w-full md:w-auto"
            disabled={pending || player.busy}
            onClick={() => done()}
          >
            Done reading
          </Button>
        </TimeUpRow>
      </div>
    </div>
  )
}

/**
 * The Recall question (L2, L6): **Recall now**, the default, with focus, or
 * **Stop for today**. No footer and no **Previous**: a choice, not a step.
 * While it shows, **×** counts as **Stop for today** (v1.3 D32).
 */
function RecallQuestion({
  lessonId,
  text,
  disabled,
  onAnswer,
}: {
  lessonId: string
  text: string
  disabled: boolean
  onAnswer: (recall: RecallAnswer) => void
}) {
  const player = usePlayer()
  const now = useRef<HTMLButtonElement>(null)
  const id = useId()

  // Focus once the ask's round trip has settled and the button is enabled.
  const focused = useRef(false)
  useEffect(() => {
    if (disabled || focused.current) return
    focused.current = true
    now.current?.focus()
  }, [disabled])

  useEffect(() => {
    player.setExitEvent({
      event: { kind: "read-done", recall: "stop" },
      expected: {
        session: { unit: "lesson", lessonId },
        lesson: { step: "read" },
      },
    })
    return () => player.setExitEvent(null)
    // Only while it shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      <div className="flex flex-col gap-2">
        <h2 tabIndex={-1} className="text-xl font-semibold outline-none">
          Recall while it&apos;s fresh?
        </h2>
        <p id={id} className="max-w-md text-sm text-muted-foreground">
          {text}
        </p>
      </div>
      <div className="flex w-full flex-col gap-2 md:w-auto md:flex-row">
        <Button
          ref={now}
          size="lg"
          className="min-h-11"
          aria-describedby={id}
          disabled={disabled}
          onClick={() => onAnswer("now")}
        >
          Recall now
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="min-h-11"
          disabled={disabled}
          onClick={() => onAnswer("stop")}
        >
          Stop for today
        </Button>
      </div>
    </div>
  )
}
