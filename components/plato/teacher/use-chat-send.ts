"use client"

// What the chat's page sends: a message, Stop and Try again (v3 D45, D46).

import { useCallback, useState, type Dispatch } from "react"

import { draftKey, idFor, type SendId } from "@/lib/tutor/draft"
import type { DraftStore } from "@/lib/tutor/draft-store"
import { isGone } from "@/lib/tutor/gone"
import type { PageAction } from "@/lib/tutor/page-state"

import type { ChatState } from "./chat-view"

export const BASE = "/api/chat"
/** What the server answers for a chat that is not there (lib/teacher/actions). */
const GONE = "No such chat"

export const gone = (res: Response) => isGone(res, GONE)

const post = (chatId: string, action: string, body: unknown) =>
  fetch(`${BASE}/${encodeURIComponent(chatId)}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

const sendIdKey = (chatId: string) => `${draftKey(chatId)}.send`

function readSendId(chatId: string): SendId | null {
  try {
    const raw = sessionStorage.getItem(sendIdKey(chatId))
    return raw ? (JSON.parse(raw) as SendId) : null
  } catch {
    return null
  }
}

export function useChatSend({
  chatId,
  store,
  callId,
  dispatch,
  heard,
  onDeleted,
}: {
  chatId: string
  store: DraftStore
  /** The running turn, or the failed one. */
  callId: string | null
  dispatch: Dispatch<PageAction<ChatState>>
  /** How many states the stream has brought. */
  heard: () => number
  onDeleted: () => void
}) {
  const [sending, setSending] = useState(false)

  /**
   * An action's answer carries the state, so the page need not wait for the
   * stream. `before` is `heard()` as the action was sent.
   */
  const answered = useCallback(
    async (res: Response, before: number) => {
      if (await gone(res)) return onDeleted()
      if (!res.ok) return
      const body = (await res.json().catch(() => null)) as {
        state?: ChatState
      } | null
      if (body?.state && heard() === before)
        dispatch({ type: "state", state: body.state })
    },
    [dispatch, heard, onDeleted]
  )

  const send = useCallback(async () => {
    const text = store.get()
    if (!/\S/.test(text) || sending) return
    const sid = idFor(readSendId(chatId), text)
    try {
      sessionStorage.setItem(sendIdKey(chatId), JSON.stringify(sid))
    } catch {
      // The id is then new each time.
    }
    setSending(true)
    const before = heard()
    try {
      const res = await post(chatId, "say", { id: sid.id, text })
      // Emptied only once the server has saved it, and only if it is still
      // the text that was sent.
      if (res.ok) {
        try {
          sessionStorage.removeItem(sendIdKey(chatId))
        } catch {
          // Nothing to remove then.
        }
        if (store.get() === text) store.set("")
        // On a phone the keyboard closes after sending (wireframes B).
        if (!window.matchMedia("(hover: hover)").matches)
          (document.activeElement as HTMLElement | null)?.blur()
      }
      await answered(res, before)
    } catch {
      // Not saved: the text stays in the box.
    } finally {
      setSending(false)
    }
  }, [answered, chatId, heard, sending, store])

  const act = useCallback(
    (action: "stop" | "retry") => {
      const before = heard()
      void post(chatId, action, { callId })
        .then((res) => answered(res, before))
        .catch(() => {})
    },
    [answered, callId, chatId, heard]
  )
  const stop = useCallback(() => act("stop"), [act])
  const retry = useCallback(() => act("retry"), [act])

  return { sending, send, stop, retry }
}
