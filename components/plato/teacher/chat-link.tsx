"use client"

import Link from "next/link"
import type { ReactNode } from "react"

import { useCover } from "@/components/plato/cover/cover-context"

/** A link to a chat: its frame shows at the press (v3.2 FR-006). */
export function ChatLink({
  chatId,
  name,
  className,
  children,
}: {
  chatId: string
  name: string | null
  className: string
  children: ReactNode
}) {
  const cover = useCover()
  return (
    <Link
      href={`/chat/${chatId}`}
      onNavigate={() => cover.toChat(chatId, name)}
      className={className}
    >
      {children}
    </Link>
  )
}
