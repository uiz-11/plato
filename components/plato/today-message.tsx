"use client"

// Shows the message a page left for Subjects, once (v2.3 D47).

import { useEffect } from "react"

import { showBottomMessage } from "@/components/plato/bottom-message"
import { takeTodayMessage } from "@/lib/tutor/today-message"

export function TodayMessage() {
  useEffect(() => {
    const text = takeTodayMessage()
    // After the effects of this commit: in development React runs them twice,
    // and the shell's cleanup in between would take the message away.
    if (text) queueMicrotask(() => showBottomMessage(text))
  }, [])
  return null
}
