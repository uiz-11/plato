"use client"

// The chat's header, for the page and for its frame (v3.2 D60).

import { ChevronLeftIcon, EllipsisIcon } from "lucide-react"
import Link from "next/link"
import type { ReactNode } from "react"

import { useCover } from "@/components/plato/cover/cover-context"
import { useWords } from "@/components/plato/words"
import { Button } from "@/components/ui/button"
import { langOf } from "@/lib/words/lang"

/**
 * Around the box at the bottom. The phone app says how far the box stands from
 * the bottom (the plan's The bottom edge); 8 above an open keyboard.
 */
export const CHAT_BAR =
  "mx-auto w-full max-w-2xl shrink-0 px-4 pb-[var(--app-box-bottom,16px)] max-md:has-[textarea:focus]:pb-2 md:px-5 md:pb-5"

export function ChatHeader({ name, menu }: { name: string; menu: ReactNode }) {
  const w = useWords()
  const cover = useCover()
  return (
    <header className="flex h-[54px] shrink-0 items-center gap-1 border-b px-2">
      <Link
        href="/"
        onNavigate={cover.toSubjects}
        data-slot="back-arrow"
        aria-label={w["names.backToSubjects"]}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg focus-ring"
      >
        <ChevronLeftIcon className="size-5" />
      </Link>
      <h1
        lang={langOf(name)}
        className="min-w-0 flex-1 truncate text-base font-semibold"
      >
        {name}
      </h1>
      {menu}
    </header>
  )
}

/**
 * The ⋯ of a frame: it looks as the menu's button and is off, so that nothing
 * takes a press for one the menu will answer.
 */
export function MenuLook() {
  const w = useWords()
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={w["names.subjectActions"]}
      disabled
      className="size-11 disabled:opacity-100"
    >
      <EllipsisIcon aria-hidden />
    </Button>
  )
}
