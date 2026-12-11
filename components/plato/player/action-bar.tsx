"use client"

import { useCallback, useEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { TimeUpRow } from "./time-up"

import { usePlayer } from "./runtime"

const BARS = '[data-slot="action-bar"]'

/**
 * Sets `--player-bar-h` on the player to the height of the pinned bar (the
 * tallest, should there be more than one), so focused content scrolls clear
 * of it (globals.css), or clears it when no bar is pinned.
 */
function syncBarHeight(main: HTMLElement) {
  const pinned = [...main.querySelectorAll<HTMLElement>(BARS)].filter(
    (bar) => getComputedStyle(bar).position === "sticky"
  )
  if (pinned.length === 0) {
    main.style.removeProperty("--player-bar-h")
    return
  }
  const height = Math.max(...pinned.map((bar) => bar.offsetHeight))
  main.style.setProperty("--player-bar-h", `${height}px`)
}

/**
 * **Previous** (v1.3 D41, D43, D44): opens the look-back at the last finished
 * item. Disabled with `aria-disabled`, kept in place, on the session's first
 * screen so the footer does not shift. An icon on a phone.
 */
export function PreviousButton({
  small = false,
  className,
}: {
  /** A small text button, under a review's grades on a phone (D64, J5). */
  small?: boolean
  className?: string
}) {
  const player = usePlayer()
  const enabled = player.canGoBack
  return (
    <Button
      type="button"
      variant="ghost"
      data-slot="previous"
      aria-disabled={enabled && !player.openingLookBack ? undefined : true}
      aria-busy={player.openingLookBack || undefined}
      // Nothing to open: Tab goes past it rather than stopping on it.
      tabIndex={enabled ? undefined : -1}
      className={cn(
        small
          ? "min-h-11 self-start px-2 text-xs"
          : "min-h-11 min-w-11 shrink-0 px-2 md:min-h-8 md:px-3",
        (!enabled || player.openingLookBack) &&
          "text-muted-foreground opacity-50",
        className
      )}
      onClick={() => {
        if (enabled) player.openLookBack()
      }}
    >
      <span aria-hidden>‹</span>
      <span className={small ? undefined : "sr-only md:not-sr-only"}>
        Previous
      </span>
    </Button>
  )
}

/**
 * A player screen's actions (§9.1, WF-I): the submit, confidence and Next
 * buttons sit at the bottom of the screen. On a phone they are pinned there
 * while the item scrolls under them, so they stay within thumb reach; on
 * desktop they follow the item. Its height is kept in `--player-bar-h` on
 * the player, so a control focused above it scrolls clear of it. Once time
 * is up it carries the time-up line (v1.3 D33); `className` lays out the
 * buttons.
 */
export function ActionBar({
  className,
  ref,
  children,
  previousBelow = false,
  ...props
}: React.ComponentProps<"div"> & {
  /** On a phone, **Previous** goes under the buttons as small text (D64, J5). */
  previousBelow?: boolean
}) {
  const own = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = own.current
    const main = el?.closest<HTMLElement>('[data-slot="player-main"]')
    if (!el || !main) return
    const observer = new ResizeObserver(() => syncBarHeight(main))
    observer.observe(el)
    return () => {
      observer.disconnect()
      // Another bar may still be on screen: measure that one instead.
      syncBarHeight(main)
    }
  }, [])

  // Stable, so the caller's ref is not re-bound on every render.
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      own.current = el
      if (typeof ref === "function") ref(el)
      else if (ref) ref.current = el
    },
    [ref]
  )

  return (
    <div
      ref={setRef}
      data-slot="action-bar"
      className="sticky bottom-0 z-10 mt-auto bg-background py-2 md:static md:py-0"
      {...props}
    >
      <div className="flex items-end gap-3">
        <PreviousButton
          className={previousBelow ? "max-md:hidden" : undefined}
        />
        <TimeUpRow className={className}>
          {children}
          {previousBelow ? (
            <PreviousButton small className="md:hidden" />
          ) : null}
        </TimeUpRow>
      </div>
    </div>
  )
}
