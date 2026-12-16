// The shell's build event stream (spec FR-014, FR-016; plan: Live progress
// and notices), as Server-Sent Events. Every message is read from persisted
// state: on connect the stream sends the whole picture, then sends it again
// whenever it changes, so a tab that reconnects after a restart, a sleep or
// a dropped connection never relies on events it missed.
//
// Events:
//   builds  { builds: BuildSummary[] }    active in-app builds, queue order
//   build   BuildDetail                    with `?build=<id>`: that build,
//                                          its stages and new activity
//   notice  BuildNoticeView                claimed for this stream; the tab
//                                          acknowledges it once shown

import { randomUUID } from "node:crypto"

import type { Db } from "@/lib/db/client"

import { claimNotices, releaseNotices } from "./notices"
import { activeBuilds, buildDetail, buildsVersion } from "./view"

export interface StreamOptions {
  db: Db
  /** Milliseconds since the epoch. */
  now: () => number
  /** Claims older than this belong to an earlier process. */
  bootAt: number
  /** The build page's build, if any. */
  buildId?: string | null
  /** Whether this tab shows notices: the player defers them (SC-004). */
  notices?: boolean
  /** ChatGPT can't build now, so a failed part has no Try again. */
  blocked?: () => boolean
  signal: AbortSignal
  pollMs?: number
  /** A comment line this often keeps proxies from closing the stream. */
  heartbeatMs?: number
}

const encoder = new TextEncoder()

function frame(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

/** The event stream's body. Closes when `signal` aborts. */
export function buildEventStream(
  opts: StreamOptions
): ReadableStream<Uint8Array> {
  const { db, now, signal } = opts
  const pollMs = opts.pollMs ?? 1000
  const heartbeatMs = opts.heartbeatMs ?? 15_000
  const streamId = randomUUID()
  let version: string | null = null
  let lastActivity = 0
  let timer: ReturnType<typeof setInterval> | null = null
  let beat: ReturnType<typeof setInterval> | null = null
  let closed = false

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (closed) return
        closed = true
        if (timer) clearInterval(timer)
        if (beat) clearInterval(beat)
        signal.removeEventListener("abort", close)
        // What this tab did not acknowledge waits for the next visit.
        try {
          releaseNotices(db, streamId)
        } catch {
          // The database is closing with the process.
        }
        try {
          controller.close()
        } catch {
          // Already closed by the client.
        }
      }
      const send = () => {
        if (closed) return
        try {
          const at = now()
          const v = buildsVersion(db, at)
          if (v !== version) {
            version = v
            controller.enqueue(
              frame("builds", { builds: activeBuilds(db, at) })
            )
            if (opts.buildId) {
              const detail = buildDetail(db, opts.buildId, at, lastActivity)
              if (detail) {
                controller.enqueue(frame("build", detail))
                lastActivity = detail.activity.at(-1)?.id ?? lastActivity
              }
            }
          }
          if (opts.notices !== false)
            // Claims compare with the process start in wall-clock time,
            // which the test clock never shifts.
            for (const n of claimNotices(
              db,
              streamId,
              Date.now(),
              opts.bootAt,
              undefined,
              opts.blocked
            ))
              controller.enqueue(frame("notice", n))
        } catch {
          close()
        }
      }
      // Reconnect after 3 seconds if the connection drops.
      controller.enqueue(encoder.encode("retry: 3000\n\n"))
      if (signal.aborted) return close()
      signal.addEventListener("abort", close, { once: true })
      send()
      timer = setInterval(send, pollMs)
      beat = setInterval(() => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(": ping\n\n"))
        } catch {
          close()
        }
      }, heartbeatMs)
    },
    cancel() {
      closed = true
      if (timer) clearInterval(timer)
      if (beat) clearInterval(beat)
      try {
        releaseNotices(db, streamId)
      } catch {
        // The database is closing with the process.
      }
    },
  })
}
