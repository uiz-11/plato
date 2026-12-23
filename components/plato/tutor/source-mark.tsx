"use client"

// A source number in the tutor's text and the panel it opens (v2 wireframes E;
// decisions D125, D128). On a phone the panel is a sheet at most 70% of the
// screen high, on a computer a popover under the number, 360 px wide. ✕, Esc
// or a press outside closes it and focus goes back to the number.

import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { XIcon } from "lucide-react"
import { createContext, useContext, type ReactNode } from "react"

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { useWords } from "@/components/plato/words"
import type { Cite } from "@/lib/tutor/page-state"
import { cn } from "@/lib/utils"

/** The lesson's sources by fact id, given by the page that draws the text. */
export const CitesContext = createContext<Record<string, Cite>>({})

const MARK =
  "ml-0.5 inline-flex h-4 min-w-4 cursor-pointer items-center justify-center rounded-sm border border-muted-foreground/50 px-1 align-text-top text-[0.625rem] leading-none font-medium text-muted-foreground hover:border-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"

function Body({
  cite,
  sheet = false,
}: {
  cite: Cite
  sheet?: boolean
}): ReactNode {
  const w = useWords()
  return (
    <>
      {!sheet && (
        <div className="text-xs text-muted-foreground">
          {w["source.number"](cite.n)}
        </div>
      )}
      <div className="font-semibold">{cite.title}</div>
      {cite.passage && (
        <blockquote className="border-l-2 pl-3 text-sm break-words">
          {cite.passage}
        </blockquote>
      )}
      <a
        href={cite.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm underline underline-offset-2"
      >
        {w["source.open"](cite.site)}
      </a>
    </>
  )
}

/** The number of one fact's source; nothing when the fact is not in this lesson's material. */
export function SourceMark({ fact }: { fact: string }): ReactNode {
  const cite = useContext(CitesContext)[fact]
  const w = useWords()
  if (!cite) return null
  const label = w["source.number"](cite.n)
  return (
    <>
      <span className="md:hidden">
        <Sheet>
          <SheetTrigger
            aria-label={label}
            className={MARK}
            render={<button type="button" />}
          >
            {cite.n}
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="max-h-[70dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]"
          >
            <SheetHeader>
              <SheetTitle>{label}</SheetTitle>
              <SheetDescription className="sr-only">
                {cite.title}
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-2 px-4 pb-4">
              <Body cite={cite} sheet />
            </div>
          </SheetContent>
        </Sheet>
      </span>
      <span className="hidden md:inline">
        <Popover>
          <PopoverTrigger aria-label={label} className={cn(MARK)} nativeButton>
            {cite.n}
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[360px] max-w-[calc(100vw-2rem)] gap-2 p-4"
          >
            <PopoverPrimitive.Close
              aria-label={w["names.close"]}
              className="absolute top-2 right-2 inline-flex size-7 items-center justify-center rounded-md hover:bg-muted"
            >
              <XIcon className="size-4" />
            </PopoverPrimitive.Close>
            <Body cite={cite} />
          </PopoverContent>
        </Popover>
      </span>
    </>
  )
}
