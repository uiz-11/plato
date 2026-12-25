"use client"

// What the chat's page sends: a message, Stop and Try again (v3 D45, D46). One
// that does not get through shows the lost connection (D73), and a message that
// did arrive empties the box when it shows in the chat (D74).

import { useCallback, useEffect, useRef, useState, type Dispatch } from "react"

import { draftKey, idFor, type SendId } from "@/lib/tutor/draft"
import type { DraftStore } from "@/lib/tutor/draft-store"
import { isGone } from "@/lib/tutor/gone"
import type { PageAction } from "@/lib/tutor/page-state"

import type { ChatEntry, ChatState } from "./chat-view"

export const BASE = "/api/chat"
/** What the server answers for a chat that is not there (lib/teacher/actions). */
const GONE = "No such chat"

/** A request with no answer by then has not got through. */
const ANSWER_MS = 5_000

/**
 * Whether the chat is gone. A passcode that has run out is seen here too, in
 * any answer: the page goes to /unlock, and what was typed waits (D75).
 */
export async function gone(res: Response): Promise<boolean> {
  if (res.status === 401)
    window.location.assign(
      `/unlock?next=${encodeURIComponent(window.location.pathname)}`
    )
  return isGone(res, GONE)
}

const post = (chatId: string, action: string, body: unknown) =>
  fetch(`${BASE}/${encodeURIComponent(chatId)}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ANSWER_MS),
  }).then((res) => {
    // Something before Plato answered, or Plato could not.
    if (res.status >= 500) throw new Error(`status ${res.status}`)
    return res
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
  entries,
  callId,
  dispatch,
  onDeleted,
  onLost,
}: {
  chatId: string
  store: DraftStore
  entries: readonly ChatEntry[]
  /** The running turn, or the failed one. */
  callId: string | null
  dispatch: Dispatch<PageAction<ChatState>>
  onDeleted: () => void
  /** A request got no answer: opens the stream anew. */
  onLost: () => void
}) {
  const [sending, setSending] = useState(false)
  /** The last send not known to have arrived; the tab keeps it over a reload. */
  const waiting = useRef<SendId | null>(null)

  /** The message `id` is saved: the box is emptied if it still holds it. */
  const arrived = useCallback(
    (id: string) => {
      const sid = waiting.current ?? readSendId(chatId)
      // Known already: a text typed since is a new message, the same or not.
      if (sid?.id !== id) return
      waiting.current = null
      try {
        sessionStorage.removeItem(sendIdKey(chatId))
      } catch {
        // Nothing to remove then.
      }
      if (store.get() === sid.sent) store.set("")
    },
    [chatId, store]
  )
  useEffect(() => {
    const id = (waiting.current ?? readSendId(chatId))?.id
    if (id && entries.some((e) => e.clientId === id)) arrived(id)
  }, [arrived, chatId, entries])

  /** An action's answer carries the state, so the page need not wait for the stream. */
  const answered = useCallback(
    async (res: Response) => {
      if (await gone(res)) return onDeleted()
      if (!res.ok) return
      const body = (await res.json().catch(() => null)) as {
        state?: ChatState
      } | null
      if (body?.state) dispatch({ type: "state", state: body.state })
    },
    [dispatch, onDeleted]
  )

  const send = useCallback(async () => {
    const text = store.get()
    if (!/\S/.test(text) || sending) return
    const sid = idFor(waiting.current ?? readSendId(chatId), text)
    waiting.current = sid
    try {
      sessionStorage.setItem(sendIdKey(chatId), JSON.stringify(sid))
    } catch {
      // The page has it.
    }
    setSending(true)
    try {
      const res = await post(chatId, "say", { id: sid.id, text })
      if (res.ok) {
        arrived(sid.id)
        // On a phone the keyboard closes after sending (wireframes B).
        if (!window.matchMedia("(hover: hover)").matches)
          (document.activeElement as HTMLElement | null)?.blur()
      }
      await answered(res)
    } catch {
      // Not known to be saved: the text stays in the box.
      onLost()
    } finally {
      setSending(false)
    }
  }, [answered, arrived, chatId, onLost, sending, store])

  const act = useCallback(
    (action: "stop" | "retry") => {
      void post(chatId, action, { callId }).then(answered).catch(onLost)
    },
    [answered, callId, chatId, onLost]
  )
  const stop = useCallback(() => act("stop"), [act])
  const retry = useCallback(() => act("retry"), [act])

  return { sending, send, stop, retry }
}
