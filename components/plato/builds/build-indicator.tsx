"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { PauseIcon, PlayIcon } from "lucide-react"

import { pauseAllBuilds, resumeAllBuilds } from "@/app/actions/requests"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  PAUSE_ALL_LABEL,
  pauseAllButton,
  type PauseAllState,
} from "@/lib/builds/present"
import type { BuildSummary } from "@/lib/builds/view"
import { cn } from "@/lib/utils"

import { buildIdOf, useBuildEvents } from "./build-events"
import { useAction } from "./use-action"

/** The indicator's words for the build at the front of the queue (WF-C1, v1.4 B2). */
export function indicatorLabel(b: BuildSummary): string {
  if (b.state === "paused") return "Course paused"
  if (b.state === "queued") return "Course queued"
  // Waiting for its running call before it pauses (v1.4 B2).
  if (b.pausing) return "Pausing…"
  return b.stalled ? "Course building · stalled" : "Course building"
}

/**
 * The dot beside the words (#69, WF-F1). The three differ in fill as well as
 * colour: building is filled with a soft ring that pulses, and keeps the ring
 * but stops pulsing under reduced motion; paused is filled without a ring;
 * queued is a hollow ring. Only the ring pulses, so the dot keeps its 3:1.
 */
export const DOT: Record<"building" | "paused" | "queued", string> = {
  building:
    "animate-build-pulse bg-build ring-3 ring-build/25 motion-reduce:animate-none",
  paused: "bg-amber-500",
  queued: "border-[1.5px] border-muted-foreground",
}

/** Like the label, anything not paused or queued shows as building. */
function dotState(b: BuildSummary): keyof typeof DOT {
  return b.state === "paused" || b.state === "queued" ? b.state : "building"
}

/**
 * Every shell page shows queued, running or paused work (FR-014): one quiet
 * line for the build at the front of the queue, opening its page, with
 * "+N more" for every other active build and the Pause all / Resume all
 * button at its end (v1.4 B1, B9, B11; D56). The sidebar shows it on
 * desktop and a line under the header on phone (WF-F1). It is not a live
 * region: the toasts announce changes.
 */
export function BuildIndicator({ variant }: { variant: "sidebar" | "phone" }) {
  const { builds } = useBuildEvents()
  const pathname = usePathname()
  const front = builds[0]
  const button = pauseAllButton(builds)
  if (!front) return null
  const current = buildIdOf(pathname) === front.id
  const more = builds.length - 1
  const sidebar = variant === "sidebar"
  return (
    <div
      data-slot="build-line"
      className={cn(
        "flex gap-1",
        sidebar
          ? // With a count, the count and the button make a second row (B9).
            more > 0
            ? "items-end"
            : "items-center"
          : "items-center border-b bg-background pr-1 md:hidden"
      )}
    >
      <Link
        href={`/builds/${front.id}`}
        data-slot="build-indicator"
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-x-2 text-xs text-muted-foreground focus-ring",
          sidebar
            ? "min-h-8 flex-wrap rounded-md px-2 hover:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
            : "min-h-11 px-4"
        )}
      >
        {/* The dot and the words stay on one row and truncate; only the
            count wraps below them (B9). */}
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden
            data-state={dotState(front)}
            className={cn("size-2 shrink-0 rounded-full", DOT[dotState(front)])}
          />
          <span className="min-w-0 truncate">{indicatorLabel(front)}</span>
        </span>
        {more > 0 && (
          <span
            className={cn(
              "shrink-0",
              sidebar ? "basis-full pb-1.5 pl-4" : "ml-auto"
            )}
          >
            +{more} more
          </span>
        )}
      </Link>
      {button && <PauseAllButton state={button} variant={variant} />}
    </div>
  )
}

/**
 * ⅱ **Pause all builds** or ▷ **Resume all builds**, with no confirm (v1.4
 * B1 note 3; D57). One button whose icon and name change, so focus stays on
 * it; while its action runs it takes no press, without becoming disabled,
 * which would drop focus.
 */
function PauseAllButton({
  state,
  variant,
}: {
  state: PauseAllState
  variant: "sidebar" | "phone"
}) {
  const { pending, run } = useAction()
  const label = PAUSE_ALL_LABEL[state]
  const press = () => {
    if (pending) return
    run(state === "pause" ? pauseAllBuilds : resumeAllBuilds, () => {})
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            data-slot="pause-all"
            data-state={state}
            aria-label={label}
            aria-disabled={pending || undefined}
            onClick={press}
            className={cn(
              "shrink-0 text-muted-foreground aria-disabled:cursor-default aria-disabled:opacity-50",
              // 44 px on a phone (B11), the shell's 28 px small control on
              // desktop (D56).
              variant === "sidebar" ? "size-11 md:size-7" : "size-11"
            )}
          />
        }
      >
        {state === "pause" ? (
          <PauseIcon aria-hidden />
        ) : (
          <PlayIcon aria-hidden />
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
