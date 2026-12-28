"use client"

// What the chat's page sends: a message, Stop and Try again (v3 D45, D46). One
// that does not get through shows the lost connection (D73), and a message that
// did arrive empties the box when it shows in the chat (D74).

import { useCallback, useEffect, useRef, useState, type Dispatch } from "react"

import { draftKey, idFor, isSent, makeId, type SendId } from "@/lib/chat/draft"
import type { DraftStore } from "@/lib/chat/draft-store"
import { isGone } from "@/lib/chat/gone"
import type { PageAction } from "@/lib/chat/page-state"
import type { PictureStore } from "@/lib/chat/picture-store"

import type { ChatEntry, ChatState } from "./chat-view"
import { sendPictures } from "./send-pictures"
import type { Pressing } from "./options"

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

const address = (chatId: string, action: string) =>
  `${BASE}/${encodeURIComponent(chatId)}/${action}`

/** Throws when something before Plato answered, or Plato could not. */
const answer = (res: Response) => {
  if (res.status >= 500) throw new Error(`status ${res.status}`)
  return res
}

const post = (chatId: string, action: string, body: unknown) =>
  fetch(address(chatId, action), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ANSWER_MS),
  }).then(answer)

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
  box,
  waits,
  entries,
  callId,
  dispatch,
  heard,
  onDeleted,
  onLost,
}: {
  chatId: string
  store: DraftStore
  /** The pictures beside the text (D97). */
  box: PictureStore
  /** They were not all read back, or some are being added. */
  waits: boolean
  entries: readonly ChatEntry[]
  /** The running turn, or the failed one. */
  callId: string | null
  dispatch: Dispatch<PageAction<ChatState>>
  /** How many states the stream has brought. */
  heard: () => number
  onDeleted: () => void
  /** A request got no answer: opens the stream anew. */
  onLost: () => void
}) {
  const [sending, setSending] = useState(false)
  /** The ids of what this page sent or pressed. */
  const sentIds = useRef(new Set<string>())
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
      const pictures = box.get().pictures.map((p) => p.id)
      if (!isSent(sid, store.get(), pictures)) return
      store.set("")
      if (pictures.length) box.remove(pictures)
    },
    [box, chatId, store]
  )
  useEffect(() => {
    // What the box holds is not known yet.
    if (waits) return
    const id = (waiting.current ?? readSendId(chatId))?.id
    if (id && entries.some((e) => e.clientId === id)) arrived(id)
  }, [arrived, chatId, entries, waits])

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
    const { pictures } = box.get()
    const said = /\S/.test(text)
    if ((!said && !pictures.length) || waits || sending) return
    const sid = idFor(
      waiting.current ?? readSendId(chatId),
      text,
      undefined,
      pictures.map((p) => p.id)
    )
    waiting.current = sid
    sentIds.current.add(sid.id)
    try {
      sessionStorage.setItem(sendIdKey(chatId), JSON.stringify(sid))
    } catch {
      // The page has it.
    }
    setSending(true)
    const before = heard()
    try {
      const message = { id: sid.id, text: said ? text : "" }
      const res = pictures.length
        ? answer(await sendPictures(address(chatId, "say"), message, pictures))
        : await post(chatId, "say", message)
      if (res.ok) {
        arrived(sid.id)
        // On a phone the keyboard closes after sending (wireframes B).
        if (!window.matchMedia("(hover: hover)").matches)
          (document.activeElement as HTMLElement | null)?.blur()
      }
      await answered(res, before)
    } catch {
      // Not known to be saved: the text stays in the box.
      onLost()
    } finally {
      setSending(false)
    }
  }, [answered, arrived, box, chatId, heard, onLost, sending, store, waits])

  const act = useCallback(
    (action: "stop" | "retry") => {
      const before = heard()
      void post(chatId, action, { callId })
        .then((res) => answered(res, before))
        .catch(onLost)
    },
    [answered, callId, chatId, heard, onLost]
  )
  /** The press on its way, or taken: its option is marked until it folds. */
  const [pressing, setPressing] = useState<Pressing | null>(null)
  /** A press with no answer keeps its id, so it is not taken twice. */
  const pressed = useRef<{ key: string; id: string } | null>(null)
  const press = useCallback(
    async (entry: number, index: number | null) => {
      const key = `${entry}:${index}`
      if (pressed.current?.key !== key) pressed.current = { key, id: makeId() }
      const { id } = pressed.current
      sentIds.current.add(id)
      setPressing({ entry, index })
      setSending(true)
      const before = heard()
      try {
        const res = await post(chatId, "say", {
          id,
          option: { entry, index },
        })
        if (!res.ok) setPressing(null)
        // Another message was first: the page takes the state (v3.2 D21).
        if (res.status === 409) {
          const { state } = (await res.json()) as { state?: ChatState }
          if (state && heard() === before) dispatch({ type: "state", state })
        } else await answered(res, before)
      } catch {
        setPressing(null)
        onLost()
      } finally {
        setSending(false)
      }
    },
    [answered, chatId, dispatch, heard, onLost]
  )

  const stop = useCallback(() => act("stop"), [act])
  const retry = useCallback(() => act("retry"), [act])

  return { sending, send, press, pressing, sentIds, stop, retry }
}
