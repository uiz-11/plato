import { cn } from "@/lib/utils"

/**
 * The reviews' progress segments (v1.3 A7): the ones before the learner's
 * place dark, the place itself grey, the rest pale. In a look-back,
 * `looking` is the one being looked at: it gets a ring.
 */
export function ReviewSegments({
  total,
  place,
  looking,
}: {
  total: number
  place: number
  looking?: number
}) {
  return (
    <ol aria-hidden className="flex gap-1">
      {Array.from({ length: total }, (_, i) => (
        <li
          key={i}
          className={cn(
            "h-1.5 flex-1 rounded-full",
            i < place
              ? "bg-foreground"
              : i === place
                ? "bg-foreground/50"
                : "bg-muted",
            i === looking &&
              "ring-2 ring-foreground ring-offset-2 ring-offset-background"
          )}
        />
      ))}
    </ol>
  )
}
