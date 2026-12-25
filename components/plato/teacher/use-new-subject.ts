"use client"

// What **+** does on the chat's pages: a new subject, then its chat (v3 T008;
// D41, D111).

import { useRouter } from "next/navigation"
import { useCallback, useRef } from "react"

import { makeId } from "@/lib/tutor/draft"

export function useNewSubject(): () => void {
  const router = useRouter()
  const busy = useRef(false)
  // Kept until the chat opens, so a press after a lost answer makes no second
  // subject (D41).
  const id = useRef<string | null>(null)
  return useCallback(async () => {
    if (busy.current) return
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
        router.push(`/chat/${lessonId}`)
      }
    } catch {
      // Nothing opened; the next press tries the same subject again.
    } finally {
      busy.current = false
    }
  }, [router])
}
