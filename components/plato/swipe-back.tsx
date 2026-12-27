"use client"

import { useEffect } from "react"

import { listenForSwipeBack } from "@/lib/swipe-back"

/** The phone app's swipe back (v3.1 T007). A browser has its own. */
export function SwipeBack() {
  useEffect(() => {
    if (window.platoApp) return listenForSwipeBack()
  }, [])
  return null
}
