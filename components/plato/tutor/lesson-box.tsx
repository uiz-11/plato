"use client"

// The box at the bottom of the lesson's page: one box, one button and one line
// under them, always in the same place (wireframes A; decision D17, D22).

import Link from "next/link"
import { useLayoutEffect, useRef, type KeyboardEvent } from "react"

import { ChatGPTLogo, ManageUsageLink } from "@/components/plato/chatgpt/brand"
import type { BoxView, Line } from "@/lib/tutor/page-state"

import { words } from "./words"

const LINE_PX = 24
const PAD_PX = 10
const MAX_LINES = 5

export interface LessonBoxProps {
  view: BoxView
  draft: string
  onChange: (text: string) => void
  onSend: () => void
  onStop: () => void
  onTryAgain: () => void
}

/** Whether Enter sends: on a computer only, and never while a word is being picked. */
export function enterSends(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "keyCode"> & {
    nativeEvent: { isComposing?: boolean }
  },
  computer: boolean
): boolean {
  return (
    computer &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.nativeEvent.isComposing &&
    e.keyCode !== 229
  )
}

// The line is 12 px and one line high. A link takes 44 px below the box to tap
// without making the line taller, so the box never moves (wireframes A).
const link =
  "relative rounded-sm underline underline-offset-4 focus-ring after:absolute after:inset-x-[-4px] after:top-[-8px] after:h-11 after:content-['']"

function TryAgain({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={link}>
      {words.tryAgain}
    </button>
  )
}

function Dot() {
  return (
    <span aria-hidden className="px-[3px] text-muted-foreground">
      ·
    </span>
  )
}

function LineUnder({
  line,
  onTryAgain,
}: {
  line: Line
  onTryAgain: () => void
}) {
  const row = "flex h-[18px] items-center text-xs whitespace-nowrap"
  switch (line) {
    case "plan":
      return (
        <div className={row}>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <ChatGPTLogo className="size-3.5" />
            {words.usingPlan}
          </span>
          <Dot />
          <ManageUsageLink className={link} />
        </div>
      )
    case "ended":
      return <div className={row}>{words.ended}</div>
    case "unreachable":
      return <div className={row}>{words.unreachable}</div>
    case "usage_limit":
      return (
        <div className={row}>
          {/* The longest line: the mark goes first on a 320 px window, where the
              line would otherwise be as wide as the box (wireframes A). */}
          <ChatGPTLogo className="mr-1.5 hidden size-3.5 min-[360px]:block" />
          {words.usageLimit}
          <Dot />
          <ManageUsageLink className={link} />
          <Dot />
          <TryAgain onClick={onTryAgain} />
        </div>
      )
    case "cannot_use":
      return (
        <div className={row}>
          {words.cannotUse}
          <Dot />
          <Link href="/settings" className={link}>
            {words.openSettings}
          </Link>
          <Dot />
          <TryAgain onClick={onTryAgain} />
        </div>
      )
    case "could_not_finish":
      return (
        <div className={row}>
          {words.couldNotFinish}
          <Dot />
          <TryAgain onClick={onTryAgain} />
        </div>
      )
  }
}

export function LessonBox({
  view,
  draft,
  onChange,
  onSend,
  onStop,
  onTryAgain,
}: LessonBoxProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const value = view.show === "text" ? draft : ""
  // The box is 44 px high and grows with its text to five lines, then scrolls.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "0px"
    const max = MAX_LINES * LINE_PX + 2 * PAD_PX
    el.style.height = `${Math.min(max, Math.max(44, el.scrollHeight))}px`
  }, [value, view.show])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const computer = window.matchMedia("(hover: hover)").matches
    if (!enterSends(e, computer)) return
    e.preventDefault()
    if (view.button === "send") onSend()
  }

  return (
    <div data-slot="lesson-box" className="flex flex-col gap-2">
      {view.show !== "none" && (
        <div className="flex items-end gap-2">
          <textarea
            ref={area}
            aria-label={words.box}
            rows={1}
            value={value}
            readOnly={!view.editable}
            placeholder={
              view.show === "writing"
                ? words.writing
                : view.show === "prompt"
                  ? words.placeholder
                  : undefined
            }
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            className="min-h-11 w-full min-w-0 resize-none rounded-lg border bg-background px-3 py-[10px] text-base leading-6 outline-none read-only:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          {view.button === "stop" ? (
            <button
              type="button"
              onClick={onStop}
              className="h-11 min-w-[72px] shrink-0 rounded-lg border px-4 text-base font-medium"
            >
              {words.stop}
            </button>
          ) : view.button !== "none" ? (
            <button
              type="button"
              disabled={view.button === "send-off"}
              onClick={onSend}
              className="h-11 min-w-[72px] shrink-0 rounded-lg bg-foreground px-4 text-base font-medium text-background disabled:bg-muted disabled:text-muted-foreground"
            >
              {words.send}
            </button>
          ) : null}
        </div>
      )}
      <LineUnder line={view.line} onTryAgain={onTryAgain} />
    </div>
  )
}
