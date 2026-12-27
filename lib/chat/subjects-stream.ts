// Today's and the subject's page's stream (v2 decision D86): a line at each
// wake-up of any lesson, and one a minute, so the page refreshes its server
// part. Nothing else is sent: the page draws from `subjectBlock` again.

import { onAnyLessonChange } from "./events"

const encoder = new TextEncoder()

export const SUBJECTS_TICK_MS = 60_000

export interface SubjectsStreamOptions {
  signal: AbortSignal
  /** The minute; a test makes it short (`PLATO_SUBJECTS_TICK_MS`). */
  tickMs?: number
}

export function subjectsEventStream(
  opts: SubjectsStreamOptions
): ReadableStream<Uint8Array> {
  const { signal } = opts
  let closed = false
  let off: (() => void) | null = null
  let tick: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    closed = true
    off?.()
    if (tick) clearInterval(tick)
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (closed) return
        stop()
        signal.removeEventListener("abort", close)
        try {
          controller.close()
        } catch {
          // Already closed by the client.
        }
      }
      const send = (name: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`event: ${name}\ndata: {}\n\n`))
        } catch {
          close()
        }
      }
      off = onAnyLessonChange(() => send("change"))
      tick = setInterval(() => send("tick"), opts.tickMs ?? SUBJECTS_TICK_MS)
      if (signal.aborted) close()
      else signal.addEventListener("abort", close, { once: true })
      // A first line, so the page knows the stream is open.
      send("open")
    },
    cancel() {
      stop()
    },
  })
}
