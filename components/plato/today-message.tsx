"use client"

// Shows the message a page left for Today, once (v2.3 D47).

import { useEffect } from "react"
import { toast } from "sonner"

import { takeTodayMessage } from "@/lib/tutor/today-message"

export function TodayMessage() {
  useEffect(() => {
    const text = takeTodayMessage()
    // One id: a second message replaces the first (D47).
    if (text) toast(text, { id: "today-message" })
  }, [])
  return null
}
