"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { PartyPopperIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { AnsweredView, DraftView } from "@/lib/dal/player"
import { exerciseItemLabel } from "@/lib/engine/labels"
import { answeredAfterCorrection } from "@/lib/content/affected"
import { markExerciseItem, showsRequeueNote } from "@/lib/engine/player"
import { isWrongSure, requeueWrongSure } from "@/lib/engine/marking"
import type { LessonPosition, SessionPosition } from "@/lib/engine/types"

import { Celebration } from "./celebration"
import {
  ExerciseCard,
  type ExerciseAnswered,
  type ExerciseItem,
  type ExerciseItemAnswer,
} from "./exercise"
import { PickingUp } from "./recall-unit"
import { exerciseAnsweredFrom } from "./logic"
import { newEventId, usePlayer, useReportPosition } from "./runtime"

/** The retry key in `recall_queue`: the exercise id. */
const keyOf = (item: ExerciseItem) => item.exercise.id

/**
 * Recall exercises (WF-F1 to WF-F3): the exercises in `recall_queue`, one at
 * a time, moved through locally. A wrong *Sure* comes back three exercises
 * later, growing the queue (§7.2). The last one's **Next** completes the
 * lesson, and the lesson-complete screen (WF-E7) comes back from the server
 * (v1.4 D5).
 */
export function RecallExercises({
  lessonId,
  pickingUp,
  items: startItems,
  index: startIndex,
  answered: startAnswered,
  briefs,
  drafts,
  stage,
  complete,
}: {
  lessonId: string
  pickingUp: boolean
  stage: "exercises" | "done"
  complete: { heading: string; line: string | null } | null
  items: ExerciseItem[]
  index: number
  answered: AnsweredView | null
  briefs: Record<string, React.ReactNode>
  /** Short answers' drafts, by draft key. */
  drafts: Record<string, DraftView>
}) {
  const player = usePlayer()
  const [items, setItems] = useState(startItems)
  const [index, setIndex] = useState(startIndex)
  const [answered, setAnswered] = useState<{
    attemptId: string
    exercise: ExerciseAnswered
  } | null>(() => {
    const item = startItems[startIndex]
    const exercise =
      item && startAnswered
        ? exerciseAnsweredFrom(item.exercise, startAnswered)
        : null
    return exercise && startAnswered
      ? { attemptId: startAnswered.attemptId, exercise }
      : null
  })
  const [finishing, startFinishing] = useTransition()
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)

  const item = items[index]
  const label = item
    ? exerciseItemLabel(index, items.length, item.exercise.type)
    : ""

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    heading.current?.focus()
    player.announce(label)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  const session: SessionPosition = { unit: "lesson", lessonId }
  const lessonAt = (answeredId?: string): LessonPosition =>
    answeredId
      ? { step: "recall", phase: "exercises", index, answered: answeredId }
      : { step: "recall", phase: "exercises", index }

  if (complete) return <LessonComplete lessonId={lessonId} {...complete} />
  if (stage !== "exercises" || !item) return null

  const next = (attemptId: string) => {
    const expected = { session, lesson: lessonAt(attemptId) }
    if (index + 1 < items.length) {
      player.send({ kind: "answer-next" }, expected)
      setAnswered(null)
      setIndex(index + 1)
      return
    }
    // The last one completes the lesson on the server; the exercise stays
    // until the lesson-complete screen comes back (v1.4 D5).
    startFinishing(async () => {
      await player.finish({ kind: "answer-next" }, expected)
    })
  }

  const answer = (
    given: ExerciseItemAnswer,
    opts?: { next?: boolean; onSent?: () => void }
  ) => {
    // A short answer a correction affects is stored as written, unmarked
    // (v1.5 D37); the server checks it is affected.
    const unrated =
      given.response.type === "short" && "unrated" in given.response
    const marked = unrated
      ? null
      : markExerciseItem(item.exercise, given, "recall")
    const id = newEventId()
    player.send(
      { kind: "answer", answer: given },
      { session, lesson: lessonAt() },
      { id, onSent: opts?.onSent }
    )
    // The same re-queue the server applies, so both queues stay equal.
    // An affected exercise is never scored, so never requeued (D33).
    const grown =
      marked &&
      !answeredAfterCorrection(item.exercise, Date.now()) &&
      isWrongSure(marked)
        ? requeueWrongSure(items, index, keyOf)
        : null
    if (grown) setItems(grown)
    if (opts?.next) {
      next(id)
    } else if (marked) {
      setAnswered({ attemptId: id, exercise: { answer: given, marked } })
    }
  }

  const { draftKey } = item

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ReportPosition
        position={{ session, lesson: lessonAt(answered?.attemptId) }}
      />
      {pickingUp && index === startIndex ? <PickingUp /> : null}
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-xs font-medium text-muted-foreground outline-none"
      >
        {label}
      </h2>
      <ExerciseCard
        // A new exercise, or its retry, starts unanswered.
        key={index}
        item={item}
        answered={answered?.exercise ?? null}
        requeued={
          answered && !answeredAfterCorrection(item.exercise, Date.now())
            ? showsRequeueNote(items, index, keyOf, answered.exercise.marked)
            : false
        }
        brief={briefs[item.briefKey] ?? null}
        draftKey={draftKey}
        draft={draftKey ? (drafts[draftKey] ?? null) : null}
        pending={player.busy || finishing}
        onAnswer={answer}
        onNext={() => answered && next(answered.attemptId)}
        rated
      />
    </div>
  )
}

function ReportPosition({
  position,
}: {
  position: Parameters<typeof useReportPosition>[0]
}) {
  useReportPosition(position)
  return null
}

/** Lesson complete (WF-E7): the celebration line, then **Continue**. */
function LessonComplete({
  lessonId,
  heading,
  line,
}: {
  lessonId: string
  heading: string
  line: string | null
}) {
  const player = usePlayer()
  const [pending, startTransition] = useTransition()
  const session: SessionPosition = { unit: "lesson", lessonId }
  useReportPosition({ session, lesson: { step: "done" } })
  // **Back to …** names this screen by its heading (D42, v1.4 D10).
  useEffect(() => {
    player.setBackLabel(`Back to ${heading}`)
    return () => player.setBackLabel(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heading])
  return (
    <Celebration icon={PartyPopperIcon} heading={heading} line={line}>
      <Button
        size="lg"
        className="min-h-11 w-full md:w-auto"
        disabled={pending || player.busy}
        onClick={() =>
          startTransition(async () => {
            await player.finish(
              { kind: "continue" },
              { session, lesson: { step: "done" } }
            )
          })
        }
      >
        Continue
      </Button>
    </Celebration>
  )
}
