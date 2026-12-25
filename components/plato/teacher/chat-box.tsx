"use client"

// The box at the bottom of the chat (v3 wireframes A). It takes text at all
// times; only Send waits.

import { ArrowUpIcon, SquareIcon } from "lucide-react"
import {
  useLayoutEffect,
  useRef,
  type ClipboardEventHandler,
  type KeyboardEvent,
  type ReactNode,
} from "react"

import { enterSends } from "@/components/plato/tutor/lesson-box"
import { useWords } from "@/components/plato/words"
import { MAX_SAY } from "@/lib/teacher/limits"

const LINE_PX = 24
const PAD_PX = 12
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
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    // The box keeps its height while the text is measured: a smaller one, for
    // a moment, gives the chat more room and WebKit moves it off its end.
    const box = el.parentElement!
    box.style.height = `${box.offsetHeight}px`
    el.style.height = "0px"
    const max = MAX_LINES * LINE_PX + 2 * PAD_PX
    el.style.height = `${Math.min(max, Math.max(46, el.scrollHeight))}px`
    box.style.height = ""
  }, [draft])

  const sendOff = off || waits || (!/\S/.test(draft) && !pictures)

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!enterSends(e, hasCursor())) return
    e.preventDefault()
    if (!stops && !sendOff) onSend()
  }

  return (
    <div
      data-slot="chat-box"
      className="relative flex flex-wrap items-end overflow-hidden rounded-3xl border bg-background focus-within:ring-3 focus-within:ring-ring/50"
    >
      {pictures && <div className="w-full min-w-0">{pictures}</div>}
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
        className="min-w-0 flex-1 resize-none bg-transparent py-3 pr-1 pl-4 text-base leading-6 outline-none"
      />
      <button
        type="button"
        aria-label={stops ? w["lesson.stop"] : w["lesson.send"]}
        disabled={stops ? off : sendOff}
        // A press must not close the phone's keyboard: it stays open when
        // the message could not be sent (wireframes B).
        onPointerDown={(e) => e.preventDefault()}
        onClick={stops ? onStop : onSend}
        className="group flex size-11 shrink-0 items-center justify-center rounded-full focus-ring"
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
