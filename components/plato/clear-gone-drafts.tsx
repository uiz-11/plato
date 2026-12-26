"use client"

import { useEffect } from "react"

import { clearGoneDrafts, forgetLesson, unsentIds } from "@/lib/tutor/gone"
import { chatsWithPictures } from "@/lib/tutor/picture-store"

/** Whether this document has cleared once; a full load starts it again. */
let cleared = false

/**
 * A page that is shown again, such as the phone app's, has not loaded: it asks
 * Plato which of the chats it keeps unsent text or pictures for are gone, and
 * clears only these (v3 D76, D97). A chat made meanwhile is never in the question.
 */
async function askAndClear() {
  const ids = new Set(await chatsWithPictures())
  for (const storage of [() => localStorage, () => sessionStorage])
    try {
      for (const id of unsentIds(storage())) ids.add(id)
    } catch {
      // Nothing is kept there.
    }
  if (!ids.size) return
  const res = await fetch("/api/chat/gone", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids: [...ids] }),
  }).catch(() => null)
  if (!res?.ok) return
  const { gone } = (await res.json()) as { gone: string[] }
  for (const id of gone) forgetLesson(id)
}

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
    void askAndClear()
  }, [ids])
  useEffect(() => {
    const shown = () => {
      if (document.visibilityState === "visible") void askAndClear()
    }
    // From the browser's own cache of pages, on Back.
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) void askAndClear()
    }
    document.addEventListener("visibilitychange", shown)
    window.addEventListener("pageshow", back)
    return () => {
      document.removeEventListener("visibilitychange", shown)
      window.removeEventListener("pageshow", back)
    }
  }, [])
  return null
}
