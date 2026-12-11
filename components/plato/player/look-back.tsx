"use client"

import { useEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { backLabel } from "./logic"
import { ReviewSegments } from "./review-segments"
import { usePlayer } from "./runtime"

/**
 * The unit under a look-back stays mounted so its typed text, picks and the
 * outbox are untouched (v1.3 D40): hidden and `inert` while one is open.
 */
export function LiveUnit({ children }: { children: React.ReactNode }) {
  const { lookBack } = usePlayer()
  const away = lookBack !== null
  return (
    <div
      className={away ? "hidden" : "contents"}
      inert={away}
      aria-hidden={away || undefined}
    >
      {children}
    </div>
  )
}

/**
 * A look-back (v1.3 FR-001–FR-003; wireframes A, B): one finished screen, read
 * only, with **Previous**, **Next** and **Back to …** in its footer. It sends
 * nothing and records nothing; closing it returns to the live screen.
 */
export function LookBackLayer() {
  const player = usePlayer()
  const { lookBack } = player
  const heading = useRef<HTMLHeadingElement>(null)
  const index = lookBack?.index
  const label = lookBack?.screens[lookBack.index]?.label
  const open = lookBack !== null

  // A screen opening, or changing, takes focus and is announced (D46).
  useEffect(() => {
    if (!open) return
    heading.current?.focus()
    player.announce(`Looking back at ${label}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index])

  if (!lookBack) return null
  const { screens } = lookBack
  const screen = screens[lookBack.index]
  if (!screen) return null
  const first = lookBack.index === 0
  const last = lookBack.index === screens.length - 1
  const back = backLabel(player.current())
  const place = player.current()?.session
  // Past the reviews (the live unit is a lesson): every segment is behind them.
  const liveIndex =
    place?.unit === "reviews" ? place.index : (screen.review?.total ?? 0)

  return (
    <div data-slot="look-back" className="flex flex-1 flex-col gap-6">
      <h2
        ref={heading}
        tabIndex={-1}
        className="text-xs font-medium text-muted-foreground outline-none"
      >
        {screen.label}
      </h2>
      {screen.review ? (
        <ReviewSegments
          total={screen.review.total}
          place={liveIndex}
          looking={screen.review.index}
        />
      ) : null}
      <div className="flex flex-1 flex-col gap-6">{screen.node}</div>
      <div className="sticky bottom-0 z-10 mt-auto flex flex-col gap-2 bg-background py-2 md:static md:flex-row md:items-end md:justify-between md:py-0">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            aria-disabled={first || undefined}
            className={cn("min-h-11 md:min-h-8", first && "opacity-50")}
            onClick={() => {
              if (!first) player.lookBackTo(lookBack.index - 1)
            }}
          >
            ‹ Previous
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 md:min-h-8"
            onClick={() => {
              if (last) player.closeLookBack()
              else player.lookBackTo(lookBack.index + 1)
            }}
          >
            Next ›
          </Button>
        </div>
        <Button
          type="button"
          size="lg"
          className="min-h-11 w-full md:w-auto"
          onClick={() => player.closeLookBack()}
        >
          {back}
        </Button>
      </div>
    </div>
  )
}
