"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { CircleCheckBigIcon, TrophyIcon } from "lucide-react"

import { startSession } from "@/app/actions/sessions"
import { Button } from "@/components/ui/button"
import type { CourseCompleteUnitView } from "@/lib/dal/player"

import { PendingSubmit } from "../pending-submit"
import { Celebration } from "./celebration"
import { usePlayer } from "./runtime"

/**
 * Session complete (WF-E8): a celebration with the summary line (§7.7),
 * **Keep going** when a new session would hold work, and **Back to Today** or
 * **Back to course**, wherever the session started (#28). No confetti when
 * the session was cut short inside a lesson or checkpoint (v1.3 D34).
 */
export function SessionComplete({
  line,
  confetti,
  keepGoing,
  returnTo,
}: {
  line: string
  confetti: boolean
  keepGoing: { courseId: string | null; fromCourse: boolean } | null
  returnTo: string
}) {
  const router = useRouter()
  return (
    <Celebration
      icon={CircleCheckBigIcon}
      heading="Session complete"
      line={line}
      confetti={confetti}
    >
      <div className="flex w-full flex-col gap-2 md:w-auto md:flex-row">
        {keepGoing ? (
          <form
            action={startSession.bind(
              null,
              // No lead-in after Keep going (v1.4 D22).
              keepGoing.courseId
                ? {
                    kind: "standard",
                    courseId: keepGoing.courseId,
                    fromCourse: keepGoing.fromCourse,
                    keepGoing: true,
                  }
                : { kind: "standard", keepGoing: true }
            )}
          >
            <PendingSubmit size="lg" className="min-h-11 w-full md:w-auto">
              Keep going
            </PendingSubmit>
          </form>
        ) : null}
        <Button
          size="lg"
          variant={keepGoing ? "outline" : "default"}
          className="min-h-11"
          onClick={() => router.replace(returnTo)}
        >
          {returnTo === "/" ? "Back to Today" : "Back to course"}
        </Button>
      </div>
    </Celebration>
  )
}

/**
 * Course complete (WF-G3): the course's shape, then each key question with
 * its number of notes; it ends on the learner's questions, not a score.
 * **Continue** goes to the session summary, or leaves when **×** showed this
 * screen (#28).
 */
export function CourseComplete({
  line,
  keyQuestions,
  exited,
  returnTo,
}: Pick<CourseCompleteUnitView, "line" | "keyQuestions" | "exited"> & {
  returnTo: string
}) {
  const router = useRouter()
  const player = usePlayer()
  const [pending, startTransition] = useTransition()
  const session = { unit: "end", screen: "course-complete" } as const
  return (
    <Celebration icon={TrophyIcon} heading="Course complete" line={line}>
      <ul className="flex w-full max-w-md flex-col divide-y rounded-lg border text-left">
        {keyQuestions.map((q) => (
          <li key={q.id} className="flex items-start gap-3 p-3 text-sm">
            <span className="font-medium text-muted-foreground">
              {q.id.toUpperCase()}
            </span>
            <span className="flex-1">{q.text}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {q.notes}
            </span>
          </li>
        ))}
      </ul>
      <Button
        size="lg"
        className="min-h-11 w-full md:w-auto"
        disabled={pending || player.busy}
        onClick={() =>
          exited
            ? router.replace(returnTo)
            : startTransition(async () => {
                await player.finish(
                  { kind: "continue" },
                  { session, lesson: null }
                )
              })
        }
      >
        Continue
      </Button>
    </Celebration>
  )
}
