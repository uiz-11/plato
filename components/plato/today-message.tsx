"use client"

// Shows the message a page left for Today, once (v2.3 D47).

import { useEffect } from "react"
import { toast } from "sonner"

import { takeTodayMessage } from "@/lib/tutor/today-message"

/** Shows `text` on Today now. One id: a second message replaces the first (D47). */
export function showTodayMessage(text: string): void {
  toast(text, { id: "today-message" })
}

export function TodayMessage() {
  useEffect(() => {
    const text = takeTodayMessage()
    if (text) showTodayMessage(text)
  }, [])
  return null
}
