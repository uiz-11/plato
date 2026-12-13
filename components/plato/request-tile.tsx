import Link from "next/link"

import { Badge } from "@/components/ui/badge"
import type { RequestRow } from "@/lib/engine/today"
import { cn } from "@/lib/utils"

import { RequestMenu } from "./builds/request-menu"

export const BUILD_STATE_LABEL = {
  queued: "Queued",
  building: "Building",
  paused: "Paused",
} as const

/** The request's status, or its build's while one is active (spec FR-009). */
function badge(r: RequestRow): string {
  if (r.status === "building") return BUILD_STATE_LABEL[r.build]
  return r.status === "not_built" ? "Not built" : "Not started"
}

/**
 * A request the learner made (WF-A1, WF-H1; v1.1 WF-C1): dashed and muted,
 * since there is no course to open yet. The title is the start of the
 * learner's own words, cut with an ellipsis. Shaped like a course card so it
 * sits in the same grid.
 *
 * A request with an in-app build opens its build page. A *Not started*
 * request has ⋯ with **Build course**, unavailable while the operator holds
 * it (*With the operator*, FR-022).
 */
export function RequestTile({
  request,
  connected = false,
  className,
}: {
  request: RequestRow
  /** ChatGPT is *Connected*: Build course shows whose plan it uses. */
  connected?: boolean
  className?: string
}) {
  const reserved =
    request.status === "not_started" && request.reservedByOperator
  const body = (
    <>
      <span className="line-clamp-2 text-sm" title={request.text}>
        {request.text}
      </span>
      {request.status === "not_built" && (
        <span className="text-xs">{request.reason}</span>
      )}
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
        <Badge variant="outline">{badge(request)}</Badge>
        {reserved && <span>With the operator</span>}
      </span>
    </>
  )
  const tile =
    "flex flex-col items-start gap-2 rounded-xl border border-dashed p-3 text-muted-foreground"

  if (request.buildId)
    return (
      <Link
        href={`/builds/${request.buildId}`}
        data-slot="request-tile"
        className={cn(
          tile,
          "focus-ring transition-colors hover:bg-muted/50",
          className
        )}
      >
        {body}
      </Link>
    )
  return (
    <div
      data-slot="request-tile"
      className={cn(
        tile,
        "relative",
        request.status === "not_started" && "pr-12 md:pr-10",
        className
      )}
    >
      {body}
      {request.status === "not_started" && (
        <RequestMenu
          requestId={request.id}
          text={request.text}
          reserved={reserved}
          connected={connected}
        />
      )}
    </div>
  )
}
