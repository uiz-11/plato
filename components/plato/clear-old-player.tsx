"use client"

import { useEffect } from "react"

import { clearOldPlayerKeys } from "@/lib/tutor/old-player-keys"

/**
 * The first v2 page opened on a device removes what the old player kept in
 * the browser (v2 D134). Nothing is remembered: nothing writes those keys any
 * more, so each load finds none.
 */
export function ClearOldPlayer() {
  useEffect(() => {
    try {
      clearOldPlayerKeys(window.localStorage)
    } catch {
      // A browser that will not give storage has nothing to clear.
    }
  }, [])
  return null
}
