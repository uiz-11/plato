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
 * phone, and on desktop right-aligned in the space between **Previous** and
 * the main button, next to it (L1, L5). Without the line it is the buttons
 * alone, laid out by `className`.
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
        <p className="text-center text-sm text-muted-foreground md:order-first md:flex-1 md:text-right">
          {line}
        </p>
      ) : null}
      {/* The line takes the slack and the buttons their own width, so the line
          ends right where they begin (L1). */}
      <div
        className={cn(
          // A lone main button sits at the right of the footer (A1 note 3).
          className ?? "md:flex md:justify-end"
        )}
      >
        {children}
      </div>
    </div>
  )
}
