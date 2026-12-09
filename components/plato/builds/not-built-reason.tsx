"use client"

import Link from "next/link"
import { InfoIcon } from "lucide-react"

import { oneLineReason } from "@/lib/builds/present"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/**
 * Why a part wasn't built (v1.2 WF-B3): a toggletip, because it holds a link.
 * Click or tap opens it, hover too, and Esc or a click outside closes it.
 */
export function NotBuiltReason({
  name,
  reason,
  buildId,
}: {
  /** "Lesson 3" */
  name: string
  reason: string
  buildId: string
}) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Why ${name} wasn't built`}
            className="size-11 shrink-0 md:size-8"
          />
        }
      >
        <InfoIcon aria-hidden />
      </PopoverTrigger>
      <PopoverContent aria-label={`Why ${name} wasn't built`}>
        <p>{oneLineReason(reason)}</p>
        <Link
          href={`/builds/${buildId}`}
          className="inline-flex min-h-11 items-center self-start underline underline-offset-4 focus-ring md:min-h-0"
        >
          Details
        </Link>
      </PopoverContent>
    </Popover>
  )
}
