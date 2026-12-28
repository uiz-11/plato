"use client"

// The box at the bottom of the chat (v3 wireframes A). It takes text at all
// times; only Send waits.

import {
  ArrowUpIcon,
  LoaderCircleIcon,
  MicIcon,
  SquareIcon,
} from "lucide-react"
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
import type { VoiceView } from "@/components/plato/teacher/voice"
import { useWords } from "@/components/plato/words"
import { inApp, onPhone } from "./use-voice"
import { MAX_SAY } from "@/lib/teacher/limits"

const LINE_PX = 24
/** Above the text: in one row, with as much under it, and in two, alone. */
const ONE_PX = 46
const TOP_PX = 10
const MAX_LINES = 5

/** 0:08 */
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

const hasCursor = () => window.matchMedia("(hover: hover)").matches

export interface ChatBoxProps {
  draft: string
  /** The + at the bottom left (T006). */
  add?: ReactNode
  /** The pictures above the text, or nothing when there are none (T006). */
  pictures?: ReactNode
  /** In a frame: it takes no typing yet. */
  still?: boolean
  /** In a frame after 5 s: + and "Type a message" are grey (wireframes C). */
  shut?: boolean
  /** The pictures cannot be sent yet. */
  waits: boolean
  onPaste: ClipboardEventHandler
  /** The microphone (v3.1 FR-001). */
  voice: Pick<VoiceView, "phase" | "seconds" | "silent">
  /** Plato can't be reached. */
  voiceOff: boolean
  onVoice: () => void
  /** How often spoken text was added: each time the end of the text shows. */
  spoken: number
  /** An input method begins or ends a word. */
  onWord: (unfinished: boolean) => void
  /** The button: Stop from the moment of sending until the answer ends. */
  stops: boolean
  /** Neither button can be pressed: Plato can't be reached, or nothing to do yet. */
  off: boolean
  onChange: (text: string) => void
  onSend: () => void
  /** The finger is down on Send: the box has not lost the focus yet. */
  onSendDown?: () => void
  /** It has left again; the click, if there is one, comes at once. */
  onSendUp?: () => void
  onStop: () => void
}

export function ChatBox({
  draft,
  add,
  pictures,
  still,
  shut,
  waits,
  onPaste,
  voice,
  voiceOff,
  onVoice,
  spoken,
  onWord,
  stops,
  off,
  onChange,
  onSend,
  onSendDown,
  onSendUp,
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
  // Text typed before the page took over is in the box only: no handler heard
  // of it. The box wins over the saved draft; an empty box does not clear it.
  // A layout effect, so that it is read before the saved draft is drawn.
  useLayoutEffect(() => {
    const typed = area.current!.value
    if (typed && typed !== draft) onChange(typed)
    // Only as the box appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const pictured = !!pictures
  const { phase } = voice
  const hears = phase === "listening" || phase === "making"
  useLayoutEffect(arrange, [arrange, draft, pictured, phase])
  useLayoutEffect(() => {
    const el = area.current
    if (!el || !spoken) return
    el.scrollTop = el.scrollHeight
    // A computer where nothing has the focus: the box takes it, so Enter
    // sends. Not a phone, whose keyboard would open (v3.1 D49).
    if (document.activeElement === document.body && !onPhone() && !inApp())
      el.focus({ preventScroll: true })
    if (document.activeElement === el)
      el.setSelectionRange(el.value.length, el.value.length)
  }, [spoken])
  // A narrower window breaks lines that fitted.
  useEffect(() => {
    window.addEventListener("resize", arrange)
    return () => window.removeEventListener("resize", arrange)
  }, [arrange])

  const sendOff = off || waits || hears || (!/\S/.test(draft) && !pictures)

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!enterSends(e, hasCursor())) return
    e.preventDefault()
    if (!stops && !sendOff) onSend()
  }

  return (
    <div
      data-slot="chat-box"
      data-hears={hears || undefined}
      data-shut={shut || undefined}
      className="group/box relative flex flex-wrap items-center rounded-3xl border bg-background focus-within:border-foreground/50 data-two:items-end"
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
        readOnly={still}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onCompositionStart={() => onWord(true)}
        onCompositionEnd={() => onWord(false)}
        onFocus={arrange}
        onBlur={arrange}
        className="min-w-0 flex-1 resize-none bg-transparent pt-[11px] text-base leading-6 outline-none group-data-two/box:order-first group-data-two/box:basis-full group-data-two/box:px-4 group-data-two/box:pt-2.5 group-data-hears/box:not-group-data-two/box:placeholder:text-transparent group-data-shut/box:placeholder:opacity-50"
      />
      {hears && (
        <p
          aria-hidden
          data-slot="chat-voice"
          data-empty={draft === "" || undefined}
          // In one row: in place of "Type a message", 6 right of the cursor,
          // or 12 beside the text (D48). In two: right of the +, in the row
          // 40 high.
          className="pointer-events-none flex h-11 shrink-0 items-center gap-1.5 text-sm whitespace-nowrap tabular-nums not-group-data-two/box:not-data-empty:ml-3 group-data-two/box:-mt-1 not-group-data-two/box:data-empty:absolute not-group-data-two/box:data-empty:left-[50px]"
        >
          {phase === "listening" ? (
            <>
              <i className="size-2 rounded-full bg-(--voice)" />
              {w["chat.listening"]} {clock(voice.seconds)}
            </>
          ) : (
            w["chat.transcribing"]
          )}
        </p>
      )}
      {/* Read once, without the time; and once more when somebody is heard
          after the line that nobody was. */}
      <span role="status" className="sr-only">
        {phase === "listening" && !voice.silent
          ? w["chat.listening"]
          : phase === "making"
            ? w["chat.transcribing"]
            : ""}
      </span>
      <button
        type="button"
        data-slot="chat-microphone"
        aria-label={
          w[phase === "listening" ? "names.stopVoiceInput" : "names.voiceInput"]
        }
        // Not `disabled`: the keyboard keeps its place here (v3.1 D46).
        aria-disabled={voiceOff || phase === "making" || undefined}
        // The phone's keyboard stays as it is (wireframes B).
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!voiceOff && phase !== "making") onVoice()
        }}
        className="ml-auto flex size-11 shrink-0 items-center justify-center rounded-full focus-ring group-data-two/box:-mt-1 aria-disabled:text-(--voice-off)"
      >
        {phase === "making" ? (
          <LoaderCircleIcon className="size-5 motion-safe:animate-spin" />
        ) : (
          <span
            data-on={phase === "listening" || undefined}
            className="flex size-8 items-center justify-center rounded-full data-on:bg-(--voice-ground) data-on:text-(--voice)"
          >
            <MicIcon className="size-5" />
          </span>
        )}
      </button>
      <button
        type="button"
        aria-label={stops ? w["lesson.stop"] : w["lesson.send"]}
        disabled={stops ? off : sendOff}
        // A press must not close the phone's keyboard: it stays open when
        // the message could not be sent (wireframes B).
        onPointerDown={(e) => {
          e.preventDefault()
          if (!stops) onSendDown?.()
        }}
        onPointerUp={onSendUp}
        onPointerCancel={onSendUp}
        onClick={stops ? onStop : onSend}
        // In two rows it is at the bottom right, in a row 40 high.
        className="group flex size-11 shrink-0 items-center justify-center rounded-full focus-ring group-data-two/box:-mt-1"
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
