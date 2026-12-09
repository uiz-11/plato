"use client"

import type { ReactNode } from "react"

import type { RowState } from "@/lib/dal/course"
import { cn } from "@/lib/utils"

import { DOT } from "./build-indicator"

// A client module, so it can read the indicator's dots: one status looks the
// same in every place (v1.2 WF-A).
const PART_DOT: Record<RowState | "built", string> = {
  built: "bg-foreground",
  planned: "border border-muted-foreground/50",
  waiting: "border-[1.5px] border-amber-500",
  queued: DOT.queued,
  building: DOT.building,
  paused: DOT.paused,
  not_built: "bg-destructive",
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
      <span
        aria-hidden
        className={cn("size-2 shrink-0 rounded-full", PART_DOT[state])}
      />
      <span>{children}</span>
    </span>
  )
}
