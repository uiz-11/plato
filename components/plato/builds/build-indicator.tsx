"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import type { BuildSummary } from "@/lib/builds/view"
import { cn } from "@/lib/utils"

import { buildIdOf, useBuildEvents } from "./build-events"

/** The indicator's words for the build at the front of the queue (WF-C1). */
export function indicatorLabel(b: BuildSummary): string {
  if (b.state === "paused") return "Course paused"
  if (b.state === "queued") return "Course queued"
  return b.stalled ? "Course building · stalled" : "Course building"
}

/**
 * Every shell page shows queued, running or paused work (FR-014): one quiet
 * line for the build at the front of the queue, opening its page. The
 * sidebar shows it on desktop and a line under the header on phone (WF-F1).
 * It is not a live region: the toasts announce changes.
 */
export function BuildIndicator({ variant }: { variant: "sidebar" | "phone" }) {
  const { builds } = useBuildEvents()
  const pathname = usePathname()
  const front = builds[0]
  if (!front) return null
  const current = buildIdOf(pathname) === front.id
  const more = builds.length - 1
  return (
    <Link
      href={`/builds/${front.id}`}
      data-slot="build-indicator"
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 text-xs text-muted-foreground focus-ring",
        variant === "sidebar"
          ? "min-h-8 rounded-md px-2 hover:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
          : "min-h-11 border-b bg-background px-4 md:hidden"
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          front.state === "paused"
            ? "border border-current"
            : front.state === "queued"
              ? "bg-muted-foreground/50"
              : "animate-pulse bg-foreground motion-reduce:animate-none"
        )}
      />
      <span className="truncate">{indicatorLabel(front)}</span>
      {more > 0 && <span className="ml-auto shrink-0">+{more} queued</span>}
    </Link>
  )
}
