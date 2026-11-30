import { Badge } from "@/components/ui/badge"
import type { RequestRow } from "@/lib/engine/today"
import { cn } from "@/lib/utils"

/** The request's status, or its build's while one is active (spec FR-009). */
function badge(r: RequestRow): string {
  if (r.status === "building") return r.build // queued, building or paused
  return r.status === "not_built" ? "not built" : "not started"
}

/**
 * A request the learner made (WF-A1, WF-B2, WF-H1): dashed, muted and not
 * clickable, since there is nothing to open yet. The title is the start of
 * the learner's own words, cut with an ellipsis. Shaped like a course card
 * so it sits in the same grid.
 */
export function RequestTile({
  request,
  className,
}: {
  request: RequestRow
  className?: string
}) {
  return (
    <div
      data-slot="request-tile"
      className={cn(
        "flex flex-col items-start gap-2 rounded-xl border border-dashed p-3 text-muted-foreground",
        className
      )}
    >
      <span className="line-clamp-2 text-sm" title={request.text}>
        {request.text}
      </span>
      {request.status === "not_built" && (
        <span className="text-xs">{request.reason}</span>
      )}
      <Badge variant="outline">{badge(request)}</Badge>
    </div>
  )
}
