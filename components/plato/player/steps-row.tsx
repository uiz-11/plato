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

const STEPS: readonly LessonStep[] = [
  "warmup",
  "guess",
  "read",
  "recall",
  "answers",
]

/** Short names for the five segments (WF-E). */
const SHORT: Record<LessonStep, string> = {
  warmup: "Warm up",
  guess: "Guess first",
  read: "Read",
  recall: "Recall",
  answers: "Answers",
}

/**
 * The lesson steps row (§9.1, WF-E): five segments, step 5 dashed because it
 * is optional, and done and current steps marked with a symbol as well as
 * shade. Without a warm-up the first reads "Warm up · none". On a phone it is
 * the text "Step 3 of 5 · Read" (WF-I2.1). `current` is null once the lesson
 * is done. The unit's own report wins, since Recall exercises move on to
 * step 5 locally.
 */
export function StepsRow({
  lessonId,
  current: loaded,
  hasWarmup,
  lookable = [],
}: {
  lessonId: string
  current: LessonStep | null
  hasWarmup: boolean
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
      : `Step ${at + 1} of 5 · ${STEP_LABEL[current]}`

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
            const none = step === "warmup" && !hasWarmup
            const done = i < at && !none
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
                {none ? "Warm up · none" : SHORT[step]}
                <span className="ml-auto text-xs text-muted-foreground">
                  {i === at ? "You're here" : done || none ? "" : "Later"}
                </span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <ol aria-label="Lesson steps" className="hidden gap-1 md:flex">
        {STEPS.map((step, i) => {
          const none = step === "warmup" && !hasWarmup
          const state = none
            ? "none"
            : i < at
              ? "done"
              : i === at
                ? "current"
                : "todo"
          return (
            <li
              key={step}
              aria-current={state === "current" ? "step" : undefined}
              className={cn(
                "flex flex-1 items-center gap-1 border-t-4 pt-1 text-xs",
                step === "answers" && "border-dashed",
                state === "done" && "border-foreground",
                state === "current" && "border-foreground/50 font-medium",
                (state === "todo" || state === "none") &&
                  "border-muted text-muted-foreground"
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
                  {none ? "Warm up · none" : SHORT[step]}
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
