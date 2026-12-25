"use client"

// The lesson's event stream, kept open by the page itself (v2 plan:
// Connection lost; decision D16). A browser's EventSource closes for good on
// an answer such as 502, and the phone app does not reload a finished page,
// so the page opens a new stream every 3 s while it has none, and at once
// when it comes back into view. A stream silent for 25 s counts as lost: the
// server sends a sign of life every 10 s. A `deleted` event ends it for good:
// the subject was deleted (v2.3 D41, D42). A page whose request got no answer
// says so with the returned function, and the stream is opened anew (v3 D73).

import { useCallback, useEffect, useRef, type Dispatch } from "react"

import type { EntryView, PageAction, StateView } from "@/lib/tutor/page-state"

export const RETRY_MS = 3_000
export const SILENT_MS = 25_000

export function useLessonStream<S = StateView>(
  lessonId: string,
  lastId: () => number,
  dispatch: Dispatch<PageAction<S>>,
  onDeleted: () => void = () => {},
  /** Whose stream: a lesson's, or a chat's (v3 D45). */
  base = "/api/lessons"
): () => void {
  // The newest of these, read when a stream opens, not when the effect runs.
  const last = useRef(lastId)
  const send = useRef(dispatch)
  const deleted = useRef(onDeleted)
  const lost = useRef(() => {})
  useEffect(() => {
    last.current = lastId
    send.current = dispatch
    deleted.current = onDeleted
  })

  useEffect(() => {
    // The first meeting of a new subject has no lesson to listen to yet.
    if (lessonId === "new") return
    let source: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let silence: ReturnType<typeof setTimeout> | null = null
    let gone = false

    const clear = () => {
      if (retry) clearTimeout(retry)
      if (silence) clearTimeout(silence)
      retry = silence = null
    }
    const close = () => {
      source?.close()
      source = null
    }
    const lose = () => {
      close()
      if (gone) return
      if (silence) clearTimeout(silence)
      silence = null
      send.current({ type: "lost" })
      if (retry) clearTimeout(retry)
      retry = setTimeout(open, RETRY_MS)
    }
    const heard = () => {
      if (silence) clearTimeout(silence)
      silence = setTimeout(lose, SILENT_MS)
    }
    const open = () => {
      if (gone) return
      clear()
      close()
      const es = new EventSource(
        `${base}/${encodeURIComponent(lessonId)}/events?after=${last.current()}`
      )
      source = es
      heard()
      es.addEventListener("open", () => {
        heard()
        send.current({ type: "open" })
      })
      es.addEventListener("entry", (e) => {
        heard()
        send.current({
          type: "entry",
          entry: JSON.parse((e as MessageEvent<string>).data) as EntryView,
        })
      })
      es.addEventListener("state", (e) => {
        heard()
        send.current({
          type: "state",
          state: JSON.parse((e as MessageEvent<string>).data) as S,
        })
      })
      es.addEventListener("ping", heard)
      es.addEventListener("deleted", () => {
        // No retry and no other state: the page leaves (D42).
        gone = true
        clear()
        close()
        deleted.current()
      })
      es.addEventListener("error", lose)
    }
    const shown = () => {
      if (document.visibilityState === "visible" && !source) open()
    }

    open()
    lost.current = lose
    document.addEventListener("visibilitychange", shown)
    return () => {
      gone = true
      lost.current = () => {}
      document.removeEventListener("visibilitychange", shown)
      clear()
      close()
    }
  }, [lessonId, base])

  return useCallback(() => lost.current(), [])
}
