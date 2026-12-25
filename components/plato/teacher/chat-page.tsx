"use client"

// A subject's chat (v3 plan: The chat page; wireframes A and B): the messages,
// the box, and the stream that keeps them current.

import { ChevronLeftIcon } from "lucide-react"
import Link from "next/link"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"

import { useLessonStream } from "@/components/plato/tutor/use-lesson-stream"
import {
  usePresence,
  type PresenceOf,
} from "@/components/plato/tutor/use-presence"
import { useWords } from "@/components/plato/words"
import { draftKey, idFor, type SendId } from "@/lib/tutor/draft"
import { draftStore } from "@/lib/tutor/draft-store"
import { followTarget, keepOnShrink, stopsFollowing } from "@/lib/tutor/follow"
import { forgetLesson, markOpen } from "@/lib/tutor/gone"
import { lastEntryId, pageReducer } from "@/lib/tutor/page-state"
import { leaveTodayMessage } from "@/lib/tutor/today-message"
import { langOf } from "@/lib/words/lang"

import { ChatBox } from "./chat-box"
import { ChatEntries, WHO } from "./chat-entries"
import { failureLine, type ChatEntry, type ChatState } from "./chat-view"

const BASE = "/api/chat"
/** What the server answers for a chat that is not there (lib/teacher/actions). */
const GONE = "No such chat"
/** How many messages the server gives at once (lib/teacher/chat). */
const PART = 50

async function isGone(res: Response): Promise<boolean> {
  if (res.status !== 404) return false
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null
  return body?.error === GONE
}

const PRESENCE: PresenceOf = { base: BASE, isGone, leaves: false }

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

/** The three dots: the teacher is working and nothing new shows. */
function Dots() {
  const w = useWords()
  return (
    <div
      role="status"
      aria-label={w["lesson.writing"]}
      data-slot="chat-dots"
      className="flex h-[23px] items-center gap-[5px]"
    >
      {["bg-foreground", "bg-foreground/70", "bg-foreground/40"].map((tone) => (
        <i
          key={tone}
          className={`size-[7px] rounded-full motion-safe:animate-pulse ${tone}`}
        />
      ))}
    </div>
  )
}

export interface ChatPageProps {
  chatId: string
  entries: ChatEntry[]
  state: ChatState
  zone: string
  /** The header's ⋯ (T008). */
  menu?: ReactNode
}

export function ChatPage({
  chatId,
  entries,
  state,
  zone,
  menu,
}: ChatPageProps) {
  const w = useWords()
  const [page, dispatch] = useReducer(pageReducer<ChatState>, {
    entries: entries as never,
    state,
    lost: false,
  })
  const shown = page.entries as unknown as readonly ChatEntry[]
  const pageRef = useRef(page)
  useEffect(() => {
    pageRef.current = page
  })
  // The time the page was drawn, for "Today" and a usage limit's return.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  // The subject was deleted elsewhere: once, this device forgets what it kept,
  // and the page goes to Subjects with the message (v2.3 D44).
  const left = useRef(false)
  const onDeleted = useCallback(() => {
    if (left.current) return
    left.current = true
    forgetLesson(chatId)
    leaveTodayMessage(w["today.deletedElsewhere"])
    window.location.replace("/chat")
  }, [chatId, w])

  useEffect(() => markOpen(chatId), [chatId])
  useLessonStream<ChatState>(
    chatId,
    useCallback(() => lastEntryId(pageRef.current.entries), []),
    dispatch,
    onDeleted,
    BASE
  )
  const markActive = usePresence(chatId, true, onDeleted, PRESENCE)

  const name = page.state.subjectName ?? w["lesson.newSubject"]
  useEffect(() => {
    document.title = w["tabTitle.subject"](name)
  }, [name, w])

  // Text not sent is kept on this device for this chat.
  const store = useMemo(() => draftStore(chatId), [chatId])
  const draft = useSyncExternalStore(store.subscribe, store.get, () => "")
  const setDraft = useCallback(
    (text: string) => {
      if (!left.current) store.set(text)
    },
    [store]
  )
  const [sending, setSending] = useState(false)

  /** An action's answer carries the state, so the page need not wait for the stream. */
  const answered = useCallback(
    async (res: Response) => {
      if (await isGone(res)) return onDeleted()
      if (!res.ok) return
      const body = (await res.json().catch(() => null)) as {
        state?: ChatState
      } | null
      if (body?.state) dispatch({ type: "state", state: body.state })
    },
    [onDeleted]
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
      await answered(res)
    } catch {
      // Not saved: the text stays in the box.
    } finally {
      setSending(false)
    }
  }, [answered, chatId, sending, store])

  const { callId, writing } = page.state
  const act = useCallback(
    (action: "stop" | "retry") => {
      void post(chatId, action, { callId })
        .then(answered)
        .catch(() => {})
    },
    [answered, callId, chatId]
  )

  // Following the answer, never past the learner's last message; and a chat at
  // its end stays there when the area gets shorter, as for the keyboard.
  const area = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const placed = useRef(false)
  const lastTop = useRef(0)
  const atEnd = useRef(true)
  const learnerCount = shown.filter((e) => e.who === "learner").length
  const seenLearner = useRef(learnerCount)
  const lastLearnerTop = (el: HTMLElement) => {
    const mine = el.querySelectorAll<HTMLElement>('[data-entry="learner"]')
    return mine.length ? mine[mine.length - 1].offsetTop : el.scrollHeight
  }
  const moveTo = (el: HTMLElement, top: number) => {
    el.scrollTop = top
    lastTop.current = el.scrollTop
    atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 1
  }
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    if (learnerCount !== seenLearner.current) {
      seenLearner.current = learnerCount
      following.current = true
    }
    // A chat opens at its latest messages (FR-002).
    if (!placed.current) {
      placed.current = true
      moveTo(el, el.scrollHeight)
      return
    }
    if (!following.current) return
    moveTo(
      el,
      followTarget({
        window: el.clientHeight,
        content: el.scrollHeight,
        lastMessageTop: lastLearnerTop(el),
        scrollTop: el.scrollTop,
      })
    )
  }, [shown, learnerCount, writing])
  const writingRef = useRef(writing)
  useEffect(() => {
    writingRef.current = writing
  }, [writing])
  useEffect(() => {
    const el = area.current
    if (!el) return
    let height = el.clientHeight
    const observer = new ResizeObserver(() => {
      const after = el.clientHeight
      // A chat the learner scrolled up does not move.
      if (after < height && atEnd.current)
        moveTo(
          el,
          keepOnShrink({
            before: height,
            after,
            content: el.scrollHeight,
            scrollTop: el.scrollTop,
            lastMessageTop: lastLearnerTop(el),
            following: writingRef.current && following.current,
          })
        )
      height = after
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const onScroll = () => {
    const el = area.current
    if (!el) return
    // A scroll to where Plato put the page is not the learner's.
    if (el.scrollTop === lastTop.current) return
    markActive()
    if (stopsFollowing(lastTop.current, el.scrollTop)) following.current = false
    lastTop.current = el.scrollTop
    atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 1
  }

  const last = shown[shown.length - 1]
  const failed = !writing && page.state.failure !== null
  const [reason, again] = failed
    ? splitLine(failureLine(w, page.state, now, zone))
    : ["", ""]

  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center gap-1 border-b px-2">
        <Link
          href="/chat"
          aria-label={w["names.backToSubjects"]}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg focus-ring"
        >
          <ChevronLeftIcon className="size-5" />
        </Link>
        <h1
          lang={langOf(name)}
          className="min-w-0 flex-1 truncate text-base font-semibold"
        >
          {name}
        </h1>
        {menu}
      </header>
      <div
        ref={area}
        onScroll={onScroll}
        data-slot="chat-entries"
        className="relative min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-4 p-5">
          {/* The first line of a chat, while its start is on the page. */}
          {shown.length < PART && (
            <p className="text-sm leading-relaxed font-semibold">
              {w["today.whatDoYouWantTo"]}
            </p>
          )}
          <ChatEntries entries={shown} zone={zone} now={now}>
            {writing && !page.lost && (
              <div>
                {last?.who === "learner" && (
                  <small className={WHO}>{w["chat.teacher"]}</small>
                )}
                <Dots />
              </div>
            )}
            {failed && (
              <p data-slot="chat-error" className="-mt-2 text-xs">
                {reason}
                <button
                  type="button"
                  onClick={() => act("retry")}
                  className="relative rounded-sm whitespace-nowrap underline underline-offset-4 focus-ring after:absolute after:inset-x-[-4px] after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']"
                >
                  {again}
                </button>
              </p>
            )}
          </ChatEntries>
        </div>
      </div>
      <div
        data-slot="chat-bar"
        // The phone app says how far the box stands from the bottom (the plan's
        // The bottom edge); 8 above an open keyboard.
        className="mx-auto w-full max-w-2xl shrink-0 px-4 pb-[var(--app-box-bottom,16px)] max-md:has-[textarea:focus]:pb-2 md:px-5 md:pb-5"
      >
        {page.lost && (
          <p className="mb-2 pl-1 text-xs leading-[18px]">
            {w["underBox.cantReachPlatoWhatYou"]}
          </p>
        )}
        <ChatBox
          draft={draft}
          stops={writing || sending}
          off={page.lost || (sending && !writing)}
          onChange={setDraft}
          onSend={send}
          onStop={() => act("stop")}
        />
      </div>
    </div>
  )
}

/** "Reason · Try again" as the reason with its dot, and the button's words. */
function splitLine(line: string): [string, string] {
  const at = line.lastIndexOf(" · ") + 3
  return [line.slice(0, at), line.slice(at)]
}
