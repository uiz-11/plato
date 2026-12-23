"use client"

import { useEffect } from "react"

import { clearGoneDrafts } from "@/lib/tutor/gone"

/**
 * Every load removes the unsent text of lessons that no longer exist, in both
 * storages (v2.3 D48): how a phone closed before a delete drops it.
 */
export function ClearGoneDrafts({ ids }: { ids: string[] }) {
  useEffect(() => {
    const have = new Set(ids)
    for (const storage of [() => localStorage, () => sessionStorage])
      try {
        clearGoneDrafts(storage(), have)
      } catch {
        // A browser that will not give storage has nothing to clear.
      }
  }, [ids])
  return null
}
