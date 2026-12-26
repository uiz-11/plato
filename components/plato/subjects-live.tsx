"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"

import { skipRefresh } from "@/lib/tutor/deleting"

/**
 * Refreshes the page's server part at each line of `/api/subjects/events`,
 * and once each time the stream opens, the first time included; closed when
 * the page goes (D86).
 */
export function SubjectsLive() {
  const router = useRouter()
  useEffect(() => {
    const es = new EventSource("/api/subjects/events")
    let timer: ReturnType<typeof setTimeout> | null = null
    // Several wake-ups at once make one refresh.
    const refresh = () => {
      timer ??= setTimeout(() => {
        timer = null
        // Not while this page deletes its subject (v2.3 D26).
        if (!skipRefresh()) router.refresh()
      }, 100)
    }
    es.addEventListener("change", refresh)
    es.addEventListener("tick", refresh)
    // Once after the stream comes back from a drop (D86), and once when it
    // first opens: a change between the server's drawing and this moment
    // would otherwise wait for the minute.
    es.onopen = refresh
    return () => {
      es.close()
      if (timer) clearTimeout(timer)
    }
  }, [router])
  return null
}
