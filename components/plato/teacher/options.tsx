"use client"

// A question's options (v3.2 FR-002, FR-003; wireframes A and B): buttons
// while no message follows them, then one line that opens to read them.

import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"

import { useWords } from "@/components/plato/words"
import type { Fold } from "@/lib/chat/options"
import { langOf } from "@/lib/words/lang"
import { cn } from "@/lib/utils"

export interface Pressing {
  entry: number
  /** `null` is Not sure. */
  index: number | null
}

const SHAPE =
  "block min-h-11 w-full rounded-[14px] border px-4 py-[9px] text-left text-sm leading-[21px] break-words"
/** The pressed one, and the one under a pointer. */
const MARKED = "border-foreground/80 bg-muted text-foreground"
const GREY = "border-border bg-background text-muted-foreground"

export function Options({
  id,
  question,
  options,
  fold,
  canPress,
  pressing,
  onPress,
}: {
  id: number
  /** The question's entry. */
  question: number
  options: readonly string[]
  fold: Fold | null
  /** A message can be sent now. */
  canPress: boolean
  /** The press from this page that is on its way, or has arrived. */
  pressing: Pressing | null
  onPress: (entry: number, index: number | null) => void
}) {
  const w = useWords()
  const [open, setOpen] = useState(false)
  const line = useRef<HTMLButtonElement>(null)
  // The last option was pressed with a finger or a mouse, not a key: the line
  // is given the focus with no ring until a key or the focus moves.
  const [pointed, setPointed] = useState(false)
  const folded = fold !== null
  const mine = pressing?.entry === id
  // The button that was pressed is gone: the focus goes to the line, unless
  // it is somewhere else, as in the box.
  useLayoutEffect(() => {
    if (folded && mine && document.activeElement === document.body)
      line.current?.focus({ preventScroll: true })
  }, [folded, mine])
  // Not sure, last. One that was sent keeps the language it was sent in.
  const all = [
    ...options.map((text, index) => ({ text, index: index as number | null })),
    {
      text: fold?.pressed === null && fold.said ? fold.said : w["chat.notSure"],
      index: null,
    },
  ]

  if (!fold)
    return (
      <div
        role="group"
        aria-labelledby={`chat-entry-${question}`}
        data-slot="chat-options"
        // 12 below the question.
        className="-mt-1 flex flex-col gap-2"
      >
        {all.map(({ text, index }) => {
          const pressed = mine && pressing.index === index && !canPress
          return (
            <button
              key={index ?? "not-sure"}
              type="button"
              lang={langOf(text)}
              // Not `disabled`: the keyboard keeps its place here.
              aria-disabled={!canPress || undefined}
              // The phone's keyboard stays as it is.
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => {
                if (!canPress) return
                // A key's click counts no press of a button.
                setPointed(e.detail > 0)
                onPress(id, index)
              }}
              className={cn(
                SHAPE,
                "focus-ring",
                pressed
                  ? MARKED
                  : canPress
                    ? "border-foreground/35 bg-background pointer-fine:hover:border-foreground/80 pointer-fine:hover:bg-muted"
                    : GREY
              )}
            >
              {text}
            </button>
          )
        })}
      </div>
    )

  const Arrow = open ? ChevronUpIcon : ChevronDownIcon
  return (
    // 4 below the question.
    <div data-slot="chat-options" className="-mt-3">
      <button
        ref={line}
        type="button"
        aria-expanded={open}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
        data-pointed={pointed || undefined}
        onKeyDown={() => setPointed(false)}
        // Not when only the window is left: the line is still the focus.
        onBlur={(e) => {
          if (document.activeElement !== e.currentTarget) setPointed(false)
        }}
        // 44 to touch, and it takes no room of its own.
        className="relative flex min-w-11 items-center gap-1 rounded-sm text-xs leading-5 text-muted-foreground focus-ring after:absolute after:inset-x-0 after:-inset-y-3 data-pointed:focus-visible:ring-0"
      >
        {w["chat.optionsCount"](all.length)}
        <Arrow aria-hidden className="size-3.5" />
      </button>
      {open && (
        <ul className="mt-2 flex flex-col gap-2">
          {all.map(({ text, index }) => {
            const chosen = fold.pressed === index
            return (
              <li
                key={index ?? "not-sure"}
                lang={langOf(text)}
                data-chosen={chosen || undefined}
                className={cn(SHAPE, chosen ? MARKED : GREY)}
              >
                {text}
                {chosen && <span className="sr-only"> {w["chat.chosen"]}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
