"use client"

import { createContext, use } from "react"

import { cn } from "@/lib/utils"

// The footer line once the session's time is up (v1.3 D33, L1, L5). The
// frame decides its text; the footers that show it read it from here.

const TimeUpContext = createContext<string | null>(null)

export const TimeUpProvider = TimeUpContext.Provider

/** The time-up line's text, or null while there is time left. */
export const useTimeUpLine = () => use(TimeUpContext)

/**
 * A footer row with the time-up line: above the buttons, centred, on a
 * phone, and beside the main button on desktop (L1, L5). Without the line
 * it is the buttons alone, laid out by `className`.
 */
export function TimeUpRow({
  className,
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  const line = useTimeUpLine()
  // One tree with or without the line, so the buttons keep their focus when
  // time runs out.
  return (
    <div
      className={cn(
        "min-w-0 flex-1",
        line && "flex flex-col gap-2 md:flex-row md:items-center md:gap-4"
      )}
    >
      {line ? (
        <p className="text-center text-sm text-muted-foreground md:order-last md:text-left">
          {line}
        </p>
      ) : null}
      {/* A footer that lays its buttons out across the bar (note left, Next
          right) keeps the row's width beside the line on desktop. */}
      <div className={cn(className, line && className && "md:flex-1")}>
        {children}
      </div>
    </div>
  )
}
