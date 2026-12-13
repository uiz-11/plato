"use client"

import type { ReactNode } from "react"

import type { RowState } from "@/lib/dal/course"
import { cn } from "@/lib/utils"

import { DASH } from "../status-dot"

import { DOT } from "./build-indicator"

// A client module, so it can read the indicator's dots: one status looks the
// same in every place (v1.2 WF-A).
const PART_DOT: Record<RowState | "built", string> = {
  built: "bg-foreground",
  // Drawn as a dashed circle by `PlannedDot`, so it differs from the solid
  // ring of *Queued* by shape, not by colour (v1.2 WF-A, WF-J).
  planned: "",
  waiting: "border-[1.5px] border-amber-500",
  queued: DOT.queued,
  building: DOT.building,
  paused: DOT.paused,
  // A dot needs a saturated red, not the text red, which is paler in dark
  // so red text passes 4.5:1 (#187).
  not_built: "bg-destructive dark:bg-red-500",
}

/** *Planned*: a dashed circle, in the text's muted colour. */
function PlannedDot() {
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden
      data-shape="dashed"
      className="size-2 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeDasharray={DASH}
    >
      <circle cx="6" cy="6" r="5" />
    </svg>
  )
}

/** A build status: the word carries it, the dot is decoration (WF-J). */
export function BuildStatus({
  state,
  children,
  className,
}: {
  state: RowState | "built"
  children: ReactNode
  className?: string
}) {
  return (
    <span
      data-slot="build-status"
      data-state={state}
      className={cn(
        "inline-flex items-center gap-2 text-xs text-muted-foreground",
        className
      )}
    >
      {state === "planned" ? (
        <PlannedDot />
      ) : (
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", PART_DOT[state])}
        />
      )}
      <span>{children}</span>
    </span>
  )
}
