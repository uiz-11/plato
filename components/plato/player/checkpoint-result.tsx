"use client"

import { useEffect, useRef, useState, useTransition } from "react"

import { Button } from "@/components/ui/button"
import type { SessionPosition } from "@/lib/engine/types"

import { ActionBar } from "./action-bar"
import { BriefSheet } from "./brief-sheet"
import { RATING_GUARD_MS } from "./recall-prompt"
import { usePlayer, useBackLabel, useReportPosition } from "./runtime"

/** The checkpoint result as nodes: the server renders each question and answer (D53). */
export interface CheckpointResultNodes {
  heading: string
  score: string
  nextLine: string | null
  groups: {
    lessonId: string
    number: number
    title: string
    readMinutes: number
    right: number
    total: number
    /** The whole-lesson brief, on a lesson with a miss (D56). */
    brief: React.ReactNode | null
    rows: {
      exerciseId: string
      attemptId: string
      right: boolean
      prompt: React.ReactNode
      answer: { label: string; node: React.ReactNode } | null
    }[]
  }[]
}

/**
 * The checkpoint result (WF-K1, v1.3 D53–D58): the score, the module's
 * exercises under their lessons, **Reread** on a lesson with a miss, and
 * **Continue**. A row opens its look-back; **Back to results** returns.
 */
export function CheckpointResult({
  moduleId,
  index,
  result,
}: {
  moduleId: string
  index: number
  result: CheckpointResultNodes
}) {
  const player = usePlayer()
  const [pending, startTransition] = useTransition()
  const session: SessionPosition = { unit: "checkpoint", moduleId, index }
  useReportPosition({ session, lesson: null })
  useBackLabel("Back to results")
  // **Continue** appears where **Next** was on the last exercise: a tap that
  // landed late, or a second one, must not skip the result before it is seen.
  const [guarded, setGuarded] = useState(true)
  useEffect(() => {
    const id = setTimeout(() => setGuarded(false), RATING_GUARD_MS)
    return () => clearTimeout(id)
  }, [])

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 tabIndex={-1} className="text-2xl font-semibold outline-none">
          {result.heading}
        </h2>
        <p className="text-sm text-muted-foreground">{result.score}</p>
      </div>
      {result.groups.map((g) => (
        <Group key={g.lessonId} group={g} />
      ))}
      {result.nextLine ? (
        <p className="rounded-lg bg-muted/40 p-3 text-sm">
          <b>What happens next</b> · {result.nextLine}
        </p>
      ) : null}
      <ActionBar>
        <Button
          size="lg"
          className="min-h-11 w-full md:w-auto"
          disabled={pending || player.busy || guarded}
          onClick={() =>
            startTransition(async () => {
              await player.finish(
                { kind: "continue" },
                { session, lesson: null }
              )
            })
          }
        >
          Continue
        </Button>
      </ActionBar>
    </div>
  )
}

function Group({
  group: g,
}: {
  group: CheckpointResultNodes["groups"][number]
}) {
  const player = usePlayer()
  const [open, setOpen] = useState(false)
  const reread = useRef<HTMLButtonElement>(null)
  return (
    <section
      aria-label={`Lesson ${g.number} · ${g.title}`}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">
          Lesson {g.number} · {g.title}
          <span className="ml-2 font-normal text-muted-foreground">
            {g.right} of {g.total} right
          </span>
        </h3>
        {g.brief ? (
          <>
            <Button
              ref={reread}
              variant="outline"
              size="sm"
              className="min-h-11 md:min-h-8"
              aria-label={`Reread Lesson ${g.number}, ${g.title}`}
              onClick={() => setOpen(true)}
            >
              Reread
            </Button>
            <BriefSheet
              open={open}
              onOpenChange={setOpen}
              lesson={{
                number: g.number,
                title: g.title,
                readMinutes: g.readMinutes,
              }}
              finalFocus={reread}
            >
              {g.brief}
            </BriefSheet>
          </>
        ) : null}
      </div>
      <ul className="flex flex-col gap-2">
        {g.rows.map((r) => (
          <li key={r.exerciseId}>
            <button
              type="button"
              data-right={r.right}
              className="flex min-h-11 w-full items-start gap-3 p-3 text-left text-sm focus-ring hover:bg-muted/40"
              onClick={() => player.openLookBack({ attemptId: r.attemptId })}
            >
              <span
                aria-label={r.right ? "Right" : "Wrong"}
                className="w-4 shrink-0"
              >
                {r.right ? "✓" : "✗"}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="line-clamp-2">{r.prompt}</span>
                {r.answer ? (
                  <span className="line-clamp-1 text-muted-foreground">
                    {r.answer.label}: {r.answer.node}
                  </span>
                ) : null}
              </span>
              <span aria-hidden>›</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
