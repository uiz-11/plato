"use client"

// The page tells the server the learner is there (v2 plan: Time and the limit;
// decisions D92, D96): every 20 s while it is in view and the learner typed,
// sent, scrolled or pressed something on it in the last 5 minutes. Scrolling
// done by Plato does not count: the page tells which scrolls are the learner's.
// Going to another page of Plato posts `leave`. A `here` answered "No such
// lesson" tells a page with no stream that its subject was deleted (v2.3 D43).

import { useCallback, useEffect, useRef } from "react"

import { isGone } from "@/lib/tutor/gone"

export const SIGN_EVERY_MS = 20_000
export const ACTIVE_FOR_MS = 5 * 60_000

const post = (
  base: string,
  lessonId: string,
  action: "here" | "leave",
  keepalive = false
) =>
  fetch(`${base}/${encodeURIComponent(lessonId)}/${action}`, {
    method: "POST",
    keepalive,
    headers: { "content-type": "application/json" },
    body: "{}",
  }).catch(() => {})

/** What differs for a chat (v3 D45): its address, its words for "gone", no leave. */
export interface PresenceOf {
  base: string
  isGone: (res: Response) => Promise<boolean>
  leaves: boolean
}

const LESSON: PresenceOf = { base: "/api/lessons", isGone, leaves: true }

// A leave waits one tick, so that a page that is mounted again at once (React's
// development remount) does not leave.
const pending = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * Returns what the page calls when the learner does something that is not a
 * key or a press, such as a scroll of their own.
 */
export function usePresence(
  lessonId: string,
  on: boolean,
  onGone: () => void = () => {},
  of: PresenceOf = LESSON
): () => void {
  const active = useRef(0)
  const gone = useRef(onGone)
  useEffect(() => {
    gone.current = onGone
  })
  const mark = useCallback(() => {
    active.current = Date.now()
  }, [])

  useEffect(() => {
    if (lessonId === "new" || !on) return
    const t = pending.get(lessonId)
    if (t) {
      clearTimeout(t)
      pending.delete(lessonId)
    }
    // Opening the page is the learner doing something.
    active.current = Date.now()
    const sign = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - active.current <= ACTIVE_FOR_MS
      )
        void post(of.base, lessonId, "here").then(async (res) => {
          if (res && (await of.isGone(res))) gone.current()
        })
    }
    sign()
    const timer = setInterval(sign, SIGN_EVERY_MS)
    const events = ["keydown", "pointerdown", "touchstart", "input", "wheel"]
    for (const e of events)
      window.addEventListener(e, mark, { capture: true, passive: true })
    return () => {
      clearInterval(timer)
      for (const e of events) window.removeEventListener(e, mark, true)
      if (!of.leaves) return
      pending.set(
        lessonId,
        setTimeout(() => {
          pending.delete(lessonId)
          void post(of.base, lessonId, "leave", true)
        }, 0)
      )
    }
  }, [lessonId, on, mark, of])

  return mark
}
