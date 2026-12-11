"use client"

import { useEffect, useId, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import type { DraftView } from "@/lib/dal/player"
import { GRADE_LABEL } from "@/lib/engine/labels"
import { cleanTyped, cutTyped } from "@/lib/engine/player"
import type { Grade } from "@/lib/engine/types"

import { ActionBar } from "./action-bar"
import { useDraft } from "./runtime"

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
  // The unit under a look-back is hidden, and its keys must not answer it (D47).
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

/** What the answer box gives the rating or **Next** (v1.3 D60, D61). */
export interface BoxAnswer {
  /** The box's text, or undefined when it is blank (no answer). */
  typed?: string
  /** Call once the event is sent: the box's local copy is dropped. */
  onSent: () => void
}

/** Whether focus is in a prompt's answer box (v1.3 D63). */
export function inAnswerBox(): boolean {
  return document.activeElement?.closest('[data-slot="answer-box"]') != null
}

/** The phone layout's width rule, as `useIsMobile` and Tailwind's `md:`. */
const PHONE = "(max-width: 767px)"

/**
 * Whether a key press in the answer box reveals the answer (v1.3 D62):
 * **Enter** with no modifier, and not one that confirms an input method's
 * candidate (`isComposing`, or `keyCode` 229 in Safari).
 */
export function revealsOnEnter(e: {
  key: string
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  isComposing: boolean
  keyCode: number
}): boolean {
  return (
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.isComposing &&
    e.keyCode !== 229
  )
}

/**
 * A held **Enter** or Space: its repeats would press the button that took
 * focus after the reveal, later than `RATING_GUARD_MS` (v1.3 D62).
 */
function ignoreRepeat(e: React.KeyboardEvent) {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault()
}

/** The learner's own text, above the answer (J2, the look-back's A-frames). */
export function YouWrote({ text }: { text: string }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="rounded-lg border border-dashed p-4 text-sm"
    >
      <h3 id={id} className="mb-1 text-xs font-medium text-muted-foreground">
        You wrote
      </h3>
      <p className="whitespace-pre-wrap">{text}</p>
    </section>
  )
}

/**
 * A recall prompt (§9.1, WF-D1, WF-E1, J1–J5): the prompt, the optional
 * answer box and **Show answer**. Revealing shows what was typed, the answer,
 * then either the rating buttons ("How well did you remember?", keys 1/2/3)
 * or **Next**. The reveal is local state, so a reload shows the prompt
 * unrevealed with its text, unless the item was already answered. The box's
 * text is a draft until the rating or **Next** sends it (v1.3 D59–D62).
 */
export function RecallPrompt({
  prompt,
  answer,
  mode,
  rated,
  stored = null,
  pending = false,
  draftKey,
  draft = null,
  onRate,
  onNext,
}: {
  prompt: React.ReactNode
  answer: React.ReactNode
  /** Rating buttons (a review) or **Next** (a warm-up, or a rated review). */
  mode: "rate" | "next"
  /** The rating already given, shown on a reload before moving on. */
  rated?: Grade | null
  /** What was typed with that rating, as the server stored it (D61). */
  stored?: string | null
  pending?: boolean
  /** The box's draft key; without one the box saves nothing (D59). */
  draftKey?: string
  draft?: DraftView | null
  onRate?: (grade: Grade, box: BoxAnswer) => void
  onNext?: (box: BoxAnswer) => void
}) {
  const [revealed, setRevealed] = useState(rated != null)
  const answerId = useId()
  const ratingId = useId()
  const boxId = useId()
  const rating = mode === "rate" && revealed && rated == null
  const after = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const typed = useDraft(draftKey ?? "", draft)
  const [justRevealed, setJustRevealed] = useState(false)
  // Set from the reveal until the guard has passed: ratings are ignored.
  const [guarded, setGuarded] = useState(false)

  /** The box's text for the event; the draft stops saving (D60). */
  const boxAnswer = (): BoxAnswer => {
    typed.submit()
    return {
      typed: cleanTyped(typed.text) === undefined ? undefined : typed.text,
      onSent: typed.forget,
    }
  }
  const rateWith = (grade: Grade) => onRate?.(grade, boxAnswer())
  const rate = (grade: Grade) => {
    if (!guarded) rateWith(grade)
  }

  /** **Show answer** and **Enter** in the box: one way in, one guard. */
  const reveal = () => {
    setRevealed(true)
    setJustRevealed(true)
    setGuarded(true)
  }

  // J1, J4: the box takes focus when the prompt opens on desktop, not on a
  // phone, where the keyboard would cover the question (D63). Read now, not
  // from `useIsMobile`, which says "desktop" until hydration ends.
  useEffect(() => {
    if (!revealed && !window.matchMedia(PHONE).matches) box.current?.focus()
    // Only when the prompt opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
        rateWith(grade)
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rating, onRate, pending, guarded])

  const wrote = rated != null ? stored : (cleanTyped(typed.text) ?? null)

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="text-lg leading-relaxed font-medium">{prompt}</div>

      {revealed ? (
        <>
          {wrote ? <YouWrote text={wrote} /> : null}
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
        </>
      ) : (
        <div data-slot="answer-box" className="flex flex-col gap-1.5">
          <label htmlFor={boxId} className="text-xs text-muted-foreground">
            Your answer · optional
          </label>
          <Textarea
            ref={box}
            id={boxId}
            rows={1}
            value={typed.text}
            placeholder="Type it, or just think it"
            aria-keyshortcuts="Enter"
            // One line that grows to three, then scrolls (J1 note 1).
            className="max-h-[calc(3lh+1rem+2px)] min-h-0 resize-none overflow-y-auto"
            onChange={(e) =>
              typed.change(
                composing.current ? e.target.value : cutTyped(e.target.value)
              )
            }
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={(e) => {
              composing.current = false
              typed.change(cutTyped(e.currentTarget.value))
            }}
            onBlur={typed.blur}
            onKeyDown={(e) => {
              if (
                !revealsOnEnter({
                  ...e,
                  isComposing: e.nativeEvent.isComposing,
                })
              )
                return
              e.preventDefault()
              e.stopPropagation()
              reveal()
            }}
          />
        </div>
      )}

      <ActionBar
        ref={after}
        previousBelow={rating}
        className="flex flex-col gap-3 md:items-end"
      >
        {!revealed ? (
          <div className="flex w-full items-center gap-3 md:w-auto">
            <kbd
              aria-hidden
              className="hidden rounded border px-1.5 text-xs text-muted-foreground md:inline"
            >
              Enter
            </kbd>
            <Button
              size="lg"
              className="min-h-11 w-full md:w-auto"
              onClick={reveal}
            >
              Show answer
            </Button>
          </div>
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
                  onKeyDown={ignoreRepeat}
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
              className="min-h-11 w-full md:w-auto"
              onKeyDown={ignoreRepeat}
              onClick={() => onNext?.(boxAnswer())}
            >
              Next
            </Button>
          </div>
        )}
      </ActionBar>
    </div>
  )
}
