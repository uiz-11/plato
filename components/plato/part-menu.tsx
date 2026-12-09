"use client"

import { useTransition } from "react"
import { unstable_rethrow } from "next/navigation"
import { EllipsisIcon } from "lucide-react"
import { toast } from "sonner"

import { buildPart } from "@/app/actions/requests"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * The ⋯ menu of a *Planned* part on *Syllabus* (v1.2 WF-C1, FR-003): **Build
 * lesson** or **Build checkpoint**, which starts without a second prompt, so
 * the menu says it spends plan usage. A lesson's menu also shows **Skip
 * lesson** greyed out, since only a built lesson can be skipped (K2).
 */
export function PartMenu({
  courseId,
  kind,
  id,
  name,
  offer,
  skipHint,
}: {
  courseId: string
  kind: "lesson" | "checkpoint"
  id: string
  /** "Lesson 4", for the menu's name. */
  name: string
  /** `after` builds run first. */
  offer: { after: number }
  skipHint: boolean
}) {
  const [pending, startTransition] = useTransition()

  function build() {
    startTransition(async () => {
      try {
        const r = await buildPart(courseId, kind, id)
        // The refreshed page shows the status or the connection action; say
        // so too, or a stale row looks as if the click was ignored.
        if (!r.ok)
          toast(
            r.reason === "connection"
              ? `ChatGPT can't build ${name} now.`
              : r.reason === "not_planned"
                ? `${name} is already being built, or can't be yet.`
                : `Couldn't queue ${name}. Try later.`
          )
      } catch (err) {
        unstable_rethrow(err)
        toast.error(`Couldn't queue ${name}. Try again.`)
      }
    })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            disabled={pending}
            aria-label={`${name} options`}
            className="size-11 shrink-0 md:size-8"
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem
          className="min-h-11 flex-col items-start gap-0 md:min-h-8"
          onClick={build}
        >
          Build {kind}
          <small className="text-xs text-muted-foreground">
            Uses your ChatGPT plan.
            {offer.after > 0 &&
              ` Starts after ${offer.after} other ${offer.after === 1 ? "build" : "builds"}.`}
          </small>
        </DropdownMenuItem>
        {skipHint && (
          <DropdownMenuItem
            disabled
            className="min-h-11 flex-col items-start gap-0 md:min-h-8"
          >
            Skip lesson
            <small className="text-xs text-muted-foreground">
              Skip it once it&apos;s built
            </small>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
