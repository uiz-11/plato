"use client"

import { useEffect, useRef } from "react"

import { ChevronDownIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { STEP_LABEL } from "@/lib/engine/labels"
import type { LessonStep } from "@/lib/engine/lesson"
import { cn } from "@/lib/utils"

import { usePlayer } from "./runtime"

const STEPS: readonly LessonStep[] = ["guess", "read", "recall"]

/** Short names for the three segments (WF-E, v1.4 A2, A5). */
const SHORT: Record<LessonStep, string> = {
  guess: "Guess first",
  read: "Read",
  recall: "Recall",
}

/**
 * The lesson steps row (§9.1, WF-E): three segments, Guess first · Read ·
 * Recall (v1.4 FR-001, FR-002, A2), with done and current steps marked with a
 * symbol as well as shade. On a phone it is the text "Step 2 of 3 · Read"
 * (WF-I2.1). `current` is null once
 * the lesson is done. The unit's own report wins, since it moves on locally
 * before the server answers.
 */
export function StepsRow({
  lessonId,
  current: loaded,
  lookable = [],
}: {
  lessonId: string
  current: LessonStep | null
  /** The steps that have something to look back at, as `lessonId|step` (D45, D50). */
  lookable?: string[]
}) {
  const player = usePlayer()
  const { lessonStep } = player
  const current =
    lessonStep && lessonStep.lessonId === lessonId ? lessonStep.step : loaded
  const at = current === null ? STEPS.length : STEPS.indexOf(current)
  const label =
    current === null
      ? "All steps done"
      : `Step ${at + 1} of ${STEPS.length} · ${STEP_LABEL[current]}`

  // Step changes are announced (WF-J): moving on inside the lesson, or
  // arriving at it from the unit before, but not a page load. The lesson
  // complete screen announces itself.
  const said = useRef<string | null>(null)
  useEffect(() => {
    const was = said.current
    said.current = label
    if (current === null || was === label) return
    if (was === null && !player.arrived()) return
    player.announce(label)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label])

  // A review shown in a look-back belongs to no lesson step, so the row goes
  // while it shows; the review's own segments say where it is (#175).
  const screen = player.lookBack?.screens[player.lookBack.index]
  if (screen?.kind === "review") return null

  // A finished step is a button only when it has an item to open (D50).
  const canOpen = (step: LessonStep, i: number) =>
    i < at && lookable.includes(`${lessonId}|${step}`)
  const looked =
    player.lookBack?.screens[player.lookBack.index]?.lessonId === lessonId
      ? player.lookBack.screens[player.lookBack.index].step
      : null

  return (
    <div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              className="h-auto min-h-11 gap-1 px-0 text-xs text-muted-foreground md:hidden"
            />
          }
        >
          {label}
          <ChevronDownIcon aria-hidden className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {STEPS.map((step, i) => {
            const done = i < at
            const open = canOpen(step, i)
            return (
              <DropdownMenuItem
                key={step}
                disabled={!open && i !== at}
                className="min-h-11"
                onClick={() => {
                  if (open) player.openLookBack({ lessonId, step })
                }}
              >
                <span aria-hidden className="w-4">
                  {done ? "✓" : i === at ? "●" : ""}
                </span>
                {SHORT[step]}
                <span className="ml-auto text-xs text-muted-foreground">
                  {i === at ? "You're here" : done ? "" : "Later"}
                </span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <ol aria-label="Lesson steps" className="hidden gap-1 md:flex">
        {STEPS.map((step, i) => {
          const state = i < at ? "done" : i === at ? "current" : "todo"
          return (
            <li
              key={step}
              aria-current={state === "current" ? "step" : undefined}
              className={cn(
                "flex flex-1 items-center gap-1 border-t-4 pt-1 text-xs",
                state === "done" && "border-foreground",
                state === "current" && "border-foreground/50 font-medium",
                state === "todo" && "border-muted text-muted-foreground"
              )}
            >
              <span aria-hidden>
                {state === "done" ? "✓" : state === "current" ? "●" : ""}
              </span>
              {state === "done" && canOpen(step, i) ? (
                <button
                  type="button"
                  className={cn(
                    "cursor-pointer underline-offset-4 hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    looked === step && "font-semibold underline"
                  )}
                  onClick={() => player.openLookBack({ lessonId, step })}
                >
                  {SHORT[step]}
                  <span className="sr-only">, done, look back</span>
                </button>
              ) : (
                <>
                  {SHORT[step]}
                  {state === "done" ? (
                    <span className="sr-only">, done</span>
                  ) : null}
                </>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
