"use client"

// What **+** does on the chat's pages: a new subject, then its chat (v3 T008;
// D41, D111).

import { useRouter } from "next/navigation"
import { useCallback, useRef, useTransition } from "react"

import { makeId } from "@/lib/tutor/draft"

export function useNewSubject(): () => void {
  const router = useRouter()
  const busy = useRef(false)
  // True until the chat's page is there: until then **+** is still on screen.
  const [opening, open] = useTransition()
  // Kept until the chat opens, so a press after a lost answer makes no second
  // subject (D41).
  const id = useRef<string | null>(null)
  return useCallback(async () => {
    if (busy.current || opening) return
    busy.current = true
    id.current ??= makeId()
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ id: id.current }),
      })
      const { lessonId } = (await res.json()) as { lessonId?: string }
      if (lessonId) {
        id.current = null
        open(() => router.push(`/chat/${lessonId}`))
      }
    } catch {
      // Nothing opened; the next press tries the same subject again.
    } finally {
      busy.current = false
    }
  }, [router, opening])
}
