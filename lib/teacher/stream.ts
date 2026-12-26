// The lesson's event stream (v2 decisions D1–D3): `entry` events with the
// entry's id, `state` events, and a named `ping` every 10 s; and `deleted`,
// then the end, once the lesson is gone (v2.3 D41).

import type { Db } from "@/lib/db/client"

import { onLessonChange } from "../tutor/events"
import { entriesAfter, getLesson, readState } from "./lessons"

export interface LessonStreamOptions {
  db: Db
  lessonId: string
  /** Send the entries with an id above this. */
  after: number
  signal: AbortSignal
  pingMs?: number
  /** What a chat reads instead of a lesson's entries and state (v3 D50). */
  entries?: (after: number) => { id: number }[]
  state?: () => object | null
}

const encoder = new TextEncoder()

/**
 * Where a stream starts: `Last-Event-ID` wins over `after`; neither means the
 * beginning; anything but a non-negative safe integer is null (D1).
 */
export function startAfter(
  header: string | null,
  query: string | null
): number | null {
  const raw = header ?? query
  if (raw === null || raw === "") return raw === null ? 0 : null
  if (!/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) ? n : null
}

export function lessonEventStream(
  opts: LessonStreamOptions
): ReadableStream<Uint8Array> {
  const { db, lessonId, signal } = opts
  let last = opts.after
  let lastState = ""
  let closed = false
  let off: (() => void) | null = null
  let beat: ReturnType<typeof setInterval> | null = null
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (closed) return
        closed = true
        off?.()
        if (beat) clearInterval(beat)
        signal.removeEventListener("abort", close)
        try {
          controller.close()
        } catch {
          // Already closed by the client.
        }
      }
      const send = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text))
      }
      const flush = () => {
        if (closed) return
        try {
          // Lessons go only with their subject (v2.3 D40, D41).
          if (!getLesson(db, lessonId)) {
            send("event: deleted\ndata: {}\n\n")
            close()
            return
          }
          const entries =
            opts.entries ?? ((from) => entriesAfter(db, lessonId, from))
          for (const e of entries(last)) {
            send(`id: ${e.id}\nevent: entry\ndata: ${JSON.stringify(e)}\n\n`)
            last = e.id
          }
          const state = opts.state ? opts.state() : readState(db, lessonId)
          const text = JSON.stringify(state)
          if (state && text !== lastState) {
            lastState = text
            send(`event: state\ndata: ${text}\n\n`)
          }
        } catch {
          close()
        }
      }
      off = onLessonChange(lessonId, flush)
      beat = setInterval(
        () => send("event: ping\ndata: {}\n\n"),
        opts.pingMs ?? 10_000
      )
      if (signal.aborted) close()
      else signal.addEventListener("abort", close, { once: true })
      flush()
    },
    cancel() {
      closed = true
      off?.()
      if (beat) clearInterval(beat)
    },
  })
}
