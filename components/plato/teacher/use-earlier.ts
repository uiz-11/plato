"use client"

// The chat's earlier messages (v3 FR-002; wireframes B): loaded before the
// learner reaches the top, and added above without moving what is on screen.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
} from "react"

import { PART } from "@/lib/teacher/limits"
import type { EntryView, PageAction } from "@/lib/tutor/page-state"

import type { ChatState } from "./chat-view"
import { BASE } from "./use-chat-send"

/** Where an entry ends: its heading may go when messages are added above it. */
function endOf(area: HTMLElement, id: number) {
  const el = area.querySelector<HTMLElement>(`[data-id="${id}"]`)
  return el ? el.offsetTop + el.offsetHeight : null
}

/**
 * A part goes onto the page in two halves, the newer first, with a frame
 * between: laid out at once, 50 messages stop the scrolling of a long chat.
 */
const HALF = PART / 2

/** Once the frame that is due has been drawn. */
const drawn = () =>
  new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)))

export function useEarlier({
  chatId,
  entries,
  areaRef,
  dispatch,
  moveTo,
}: {
  chatId: string
  entries: readonly EntryView[]
  areaRef: RefObject<HTMLDivElement | null>
  dispatch: Dispatch<PageAction<ChatState>>
  moveTo: (el: HTMLElement, top: number) => void
}) {
  // Fewer than a whole part: the chat's start is on the page already.
  const [start, setStart] = useState(() => entries.length < PART)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const busy = useRef(false)
  const first = entries[0]?.id
  const anchor = useRef<{ id: number; end: number } | null>(null)
  /** Called when what was added above is on the page. */
  const added = useRef<() => void>(null)

  /** Adds above `top`, the topmost message held, and notes where that one is. */
  const add = useCallback(
    (top: number, messages: EntryView[]) => {
      const el = areaRef.current
      const end = el && endOf(el, top)
      if (end !== null) anchor.current = { id: top, end }
      dispatch({ type: "earlier", entries: messages })
    },
    [areaRef, dispatch]
  )

  const load = useCallback(async () => {
    if (busy.current || first === undefined) return
    busy.current = true
    setLoading(true)
    setFailed(false)
    try {
      const res = await fetch(
        `${BASE}/${encodeURIComponent(chatId)}/messages?before=${first}`,
        // One with no answer by then has not got through (D73).
        { signal: AbortSignal.timeout(5_000) }
      )
      if (!res.ok) throw new Error()
      const { messages } = (await res.json()) as { messages: EntryView[] }
      // All that follows waits for the second half: `busy` too, or the first
      // one's new top would ask for these again.
      const rest = messages.length - HALF
      if (rest > 0) {
        const there = new Promise<void>((done) => (added.current = done))
        add(first, messages.slice(rest))
        await there
        await drawn()
        // Measured anew: the learner may have scrolled meanwhile.
        add(messages[rest].id, messages.slice(0, rest))
      } else add(first, messages)
      if (messages.length < PART) setStart(true)
    } catch {
      setFailed(true)
    } finally {
      busy.current = false
      setLoading(false)
    }
  }, [add, chatId, first])

  /** Loads once less than two screens are left above; not again after a failure. */
  const near = useCallback(() => {
    const el = areaRef.current
    if (!el || start || failed) return
    if (el.scrollTop < 2 * el.clientHeight) void load()
  }, [areaRef, failed, load, start])

  useLayoutEffect(() => {
    const el = areaRef.current
    const held = anchor.current
    added.current?.()
    added.current = null
    if (!el || !held) return
    anchor.current = null
    const end = endOf(el, held.id)
    // From where the page is now: the learner may have scrolled meanwhile.
    if (end !== null) moveTo(el, el.scrollTop + end - held.end)
    // `start`: the chat's first line comes above too, also with nothing loaded.
  }, [areaRef, first, start, moveTo])
  // After the paint: the page is in its place by then.
  useEffect(() => {
    const later = setTimeout(near)
    return () => clearTimeout(later)
  }, [near, first])

  return { start, loading, failed, near, retry: load }
}
