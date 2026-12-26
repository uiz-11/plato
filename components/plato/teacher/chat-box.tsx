"use client"

// The box at the bottom of the chat (v3 wireframes A). It takes text at all
// times; only Send waits.

import { ArrowUpIcon, SquareIcon } from "lucide-react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ClipboardEventHandler,
  type KeyboardEvent,
  type ReactNode,
} from "react"

import { enterSends } from "@/components/plato/teacher/enter-sends"
import { useWords } from "@/components/plato/words"
import { MAX_SAY } from "@/lib/teacher/limits"

const LINE_PX = 24
/** Above the text: in one row, with as much under it, and in two, alone. */
const ONE_PX = 46
const TOP_PX = 10
const MAX_LINES = 5

const hasCursor = () => window.matchMedia("(hover: hover)").matches

export interface ChatBoxProps {
  draft: string
  /** The + at the bottom left (T006). */
  add?: ReactNode
  /** The pictures above the text, or nothing when there are none (T006). */
  pictures?: ReactNode
  /** The pictures cannot be sent yet. */
  waits: boolean
  onPaste: ClipboardEventHandler
  /** The button: Stop from the moment of sending until the answer ends. */
  stops: boolean
  /** Neither button can be pressed: Plato can't be reached, or nothing to do yet. */
  off: boolean
  onChange: (text: string) => void
  onSend: () => void
  onStop: () => void
}

export function ChatBox({
  draft,
  add,
  pictures,
  waits,
  onPaste,
  stops,
  off,
  onChange,
  onSend,
  onStop,
}: ChatBoxProps) {
  const w = useWords()
  const area = useRef<HTMLTextAreaElement>(null)
  // One row or two (wireframes A). It is written on the box itself, so that
  // the textarea stays the same one and the cursor stays in it.
  const arrange = useCallback(() => {
    const el = area.current
    if (!el) return
    const box = el.parentElement!
    const phone = !hasCursor()
    const pictured = !!box.querySelector("[data-slot=chat-box-pictures]")
    // Rows that a picture made are not held once it is gone.
    const held =
      box.hasAttribute("data-two") && !box.hasAttribute("data-pictured")
    box.toggleAttribute("data-pictured", pictured)
    // With a picture, two. Else a phone: while the keyboard is open, or the box
    // holds text. A computer: once the text did not fit in one row, until the
    // box is empty.
    let two =
      pictured ||
      (phone
        ? document.activeElement === el || el.value !== ""
        : el.value !== "" && (held || el.value.includes("\n")))
    // The box keeps its height while the text is measured: a smaller one, for
    // a moment, gives the chat more room and WebKit moves it off its end.
    box.style.height = `${box.offsetHeight}px`
    box.toggleAttribute("data-two", two)
    el.style.height = "0px"
    if (!phone && !two && el.scrollHeight > ONE_PX) {
      two = true
      box.toggleAttribute("data-two", two)
    }
    const max = TOP_PX + MAX_LINES * LINE_PX
    el.style.height = two
      ? `${Math.min(max, Math.max(TOP_PX + LINE_PX, el.scrollHeight))}px`
      : `${ONE_PX}px`
    box.style.height = ""
  }, [])
  const pictured = !!pictures
  useLayoutEffect(arrange, [arrange, draft, pictured])
  // A narrower window breaks lines that fitted.
  useEffect(() => {
    window.addEventListener("resize", arrange)
    return () => window.removeEventListener("resize", arrange)
  }, [arrange])

  const sendOff = off || waits || (!/\S/.test(draft) && !pictures)

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!enterSends(e, hasCursor())) return
    e.preventDefault()
    if (!stops && !sendOff) onSend()
  }

  return (
    <div
      data-slot="chat-box"
      className="group/box flex flex-wrap items-center rounded-3xl border bg-background focus-within:border-foreground/50 data-two:items-end"
    >
      {pictures && (
        // Cut to the box's corners here only: the buttons' focus rings reach
        // past its edge.
        <div className="order-first w-full min-w-0 overflow-hidden rounded-t-3xl">
          {pictures}
        </div>
      )}
      {add}
      <textarea
        ref={area}
        aria-label={w["names.yourMessage"]}
        placeholder={w["chat.typeAMessage"]}
        rows={1}
        maxLength={MAX_SAY}
        value={draft}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onFocus={arrange}
        onBlur={arrange}
        className="min-w-0 flex-1 resize-none bg-transparent pt-[11px] text-base leading-6 outline-none group-data-two/box:order-first group-data-two/box:basis-full group-data-two/box:px-4 group-data-two/box:pt-2.5"
      />
      <button
        type="button"
        aria-label={stops ? w["lesson.stop"] : w["lesson.send"]}
        disabled={stops ? off : sendOff}
        // A press must not close the phone's keyboard: it stays open when
        // the message could not be sent (wireframes B).
        onPointerDown={(e) => e.preventDefault()}
        onClick={stops ? onStop : onSend}
        // In two rows it is at the bottom right, in a row 40 high.
        className="group ml-auto flex size-11 shrink-0 items-center justify-center rounded-full focus-ring group-data-two/box:-mt-1"
      >
        <span className="flex size-8 items-center justify-center rounded-full bg-foreground text-background group-disabled:bg-muted group-disabled:text-muted-foreground">
          {stops ? (
            <SquareIcon className="size-3 fill-current" />
          ) : (
            <ArrowUpIcon className="size-[18px]" strokeWidth={2.25} />
          )}
        </span>
      </button>
    </div>
  )
}
