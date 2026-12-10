"use client"

import { useEffect, useId, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { GRADE_LABEL } from "@/lib/engine/labels"
import type { Grade } from "@/lib/engine/types"

import { ActionBar } from "./action-bar"

const GRADES: readonly Grade[] = ["forgot", "partly", "remembered"]

/**
 * After the answer is shown, ratings are ignored for this long. The rating
 * buttons appear where **Show answer** was, so a double tap would otherwise
 * grade the review with its second tap (#139). It also holds when the learner
 * is asked to answer first.
 */
export const RATING_GUARD_MS = 400

/**
 * Whether a key press is not a player shortcut (1/2/3): it is already
 * handled, typed in a text field, or pressed inside an open menu or dialog
 * (the ⋯ menu, a sheet), where it belongs to that overlay.
 */
export function notAShortcut(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey)
    return true
  if (inTextField(e.target)) return true
  if (document.querySelector('[role="menu"], [role="dialog"]')) return true
  // The unit under a look-back is hidden, and its keys must not answer it (D28).
  if (document.querySelector('[data-slot="look-back"]')) return true
  return false
}

/** Whether a key press belongs to a text field rather than a shortcut. */
export function inTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement &&
      !["checkbox", "radio", "button", "submit"].includes(target.type))
  )
}

/**
 * A recall prompt (§9.1, WF-D1, WF-E1): the prompt and **Show answer**.
 * Revealing shows the answer, then either the rating buttons ("How well did
 * you remember?", keys 1/2/3) or **Next**. The reveal is local state, so a
 * reload shows the prompt unrevealed, unless the item was already answered.
 */
export function RecallPrompt({
  prompt,
  answer,
  mode,
  rated,
  pending = false,
  onRate,
  onNext,
}: {
  prompt: React.ReactNode
  answer: React.ReactNode
  /** Rating buttons (a review) or **Next** (a warm-up, or a rated review). */
  mode: "rate" | "next"
  /** The rating already given, shown on a reload before moving on. */
  rated?: Grade | null
  pending?: boolean
  onRate?: (grade: Grade) => void
  onNext?: () => void
}) {
  const [revealed, setRevealed] = useState(rated != null)
  const answerId = useId()
  const ratingId = useId()
  const rating = mode === "rate" && revealed && rated == null
  const after = useRef<HTMLDivElement>(null)
  const [justRevealed, setJustRevealed] = useState(false)
  // Set from the reveal until the guard has passed: ratings are ignored.
  const [guarded, setGuarded] = useState(false)
  const rate = (grade: Grade) => {
    if (!guarded) onRate?.(grade)
  }

  useEffect(() => {
    if (!justRevealed) return
    const id = setTimeout(() => setGuarded(false), RATING_GUARD_MS)
    return () => clearTimeout(id)
  }, [justRevealed])

  // Focus moves to what replaces **Show answer**: the first rating, or Next.
  useEffect(() => {
    if (justRevealed)
      after.current
        ?.querySelector<HTMLElement>('button:not([data-slot="previous"])')
        ?.focus()
  }, [justRevealed])

  useEffect(() => {
    if (!rating || !onRate || pending || guarded) return
    const onKey = (e: KeyboardEvent) => {
      if (notAShortcut(e)) return
      const grade = GRADES[Number(e.key) - 1]
      if (grade && ["1", "2", "3"].includes(e.key)) {
        e.preventDefault()
        onRate(grade)
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [rating, onRate, pending, guarded])

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{prompt}</div>

      {revealed ? (
        <section
          aria-labelledby={answerId}
          className="rounded-lg border bg-muted/40 p-4 text-sm leading-relaxed"
        >
          <h3
            id={answerId}
            className="mb-1 text-xs font-medium text-muted-foreground"
          >
            Answer
          </h3>
          {answer}
        </section>
      ) : null}

      <ActionBar ref={after} className="flex flex-col gap-3">
        {!revealed ? (
          <Button
            size="lg"
            className="min-h-11 w-full md:w-auto md:self-start"
            onClick={() => {
              setRevealed(true)
              setJustRevealed(true)
              setGuarded(true)
            }}
          >
            Show answer
          </Button>
        ) : mode === "rate" && rated == null ? (
          <div
            role="group"
            aria-labelledby={ratingId}
            data-ready={!guarded}
            className="flex flex-col gap-2"
          >
            <p id={ratingId} className="text-sm font-medium">
              How well did you remember?
            </p>
            <div className="grid grid-cols-3 gap-2">
              {GRADES.map((g, i) => (
                <Button
                  key={g}
                  variant="outline"
                  size="lg"
                  disabled={pending}
                  className="min-h-11"
                  onClick={() => rate(g)}
                  aria-keyshortcuts={String(i + 1)}
                >
                  {GRADE_LABEL[g]}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {rated != null ? (
              <p className="text-sm text-muted-foreground">
                You said: {GRADE_LABEL[rated]}
              </p>
            ) : null}
            <Button
              size="lg"
              disabled={pending}
              className="min-h-11 w-full md:w-auto md:self-start"
              onClick={onNext}
            >
              Next
            </Button>
          </div>
        )}
      </ActionBar>
    </div>
  )
}
