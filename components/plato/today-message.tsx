"use client"

// Shows the message a page left for Today, once (v2.3 D47), and shows the page
// again if the not-found check hid it on the way here (D46).

import { useEffect } from "react"
import { toast } from "sonner"

import { takeTodayMessage } from "@/lib/tutor/today-message"

export const GONE_ATTRIBUTE = "data-plato-gone"

export function TodayMessage() {
  useEffect(() => {
    document.documentElement.removeAttribute(GONE_ATTRIBUTE)
    const text = takeTodayMessage()
    // One id: a second message replaces the first (D47).
    if (text) toast(text, { id: "today-message" })
  }, [])
  return null
}
