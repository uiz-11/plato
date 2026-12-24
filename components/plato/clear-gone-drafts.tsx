"use client"

import { useEffect } from "react"

import { clearGoneDrafts } from "@/lib/tutor/gone"

/** Whether this document has cleared once; a full load starts it again. */
let cleared = false

/**
 * Every full load removes the unsent text of lessons that no longer exist, in
 * both storages (v2.3 D48): how a phone closed before a delete drops it. Only
 * once a load: Back puts a layout on the page again from the router's cache,
 * with the ids of when it was rendered, and a lesson made since is not in them.
 */
export function ClearGoneDrafts({ ids }: { ids: string[] }) {
  useEffect(() => {
    if (cleared) return
    cleared = true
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
