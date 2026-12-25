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
import { PART } from "@/lib/teacher/limits"
import { draftStore } from "@/lib/tutor/draft-store"
import { followTarget, keepOnShrink, stopsFollowing } from "@/lib/tutor/follow"
import { forgetLesson, markOpen } from "@/lib/tutor/gone"
import {
  lastEntryId,
  pageReducer,
  type PageAction,
} from "@/lib/tutor/page-state"
import { leaveTodayMessage } from "@/lib/tutor/today-message"
import { langOf } from "@/lib/words/lang"

import { AddPictures, BoxPictures, refusalLine } from "./box-pictures"
import { ChatBox } from "./chat-box"
import { ChatEntries, WHO } from "./chat-entries"
import { failureLine, type ChatEntry, type ChatState } from "./chat-view"
import { pastedFiles, useBoxPictures } from "./use-box-pictures"
import { BASE, gone, useChatSend } from "./use-chat-send"

const PRESENCE: PresenceOf = { base: BASE, isGone: gone, leaves: false }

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
  // How many states the stream has brought: an action's reply that one of them
  // overtook is older, and is dropped.
  const states = useRef(0)
  const heard = useCallback(() => states.current, [])
  const onLost = useLessonStream<ChatState>(
    chatId,
    useCallback(() => lastEntryId(pageRef.current.entries), []),
    useCallback((a: PageAction<ChatState>) => {
      if (a.type === "state") states.current++
      dispatch(a)
    }, []),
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
  const {
    store: box,
    pictures,
    waits,
    refusal,
    add,
    remove,
    changed,
  } = useBoxPictures(chatId)
  const setDraft = useCallback(
    (text: string) => {
      if (left.current) return
      store.set(text)
      changed()
    },
    [changed, store]
  )
  const { callId, writing } = page.state
  const { sending, send, stop, retry } = useChatSend({
    chatId,
    store,
    box,
    waits,
    entries: shown,
    callId,
    dispatch,
    heard,
    onDeleted,
    onLost,
  })
  /** Plato can't be reached. */
  const cut = page.lost

  // Following the answer, never past the learner's last message; and a chat at
  // its end stays there when the area gets shorter, as for the keyboard.
  const area = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const placed = useRef(false)
  const lastTop = useRef(0)
  const learnerCount = shown.filter((e) => e.who === "learner").length
  const seenLearner = useRef(learnerCount)
  const lastLearnerTop = (el: HTMLElement) => {
    const mine = el.querySelectorAll<HTMLElement>('[data-entry="learner"]')
    return mine.length ? mine[mine.length - 1].offsetTop : el.scrollHeight
  }
  const moveTo = (el: HTMLElement, top: number) => {
    el.scrollTop = top
    lastTop.current = el.scrollTop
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
    const target = followTarget({
      window: el.clientHeight,
      content: el.scrollHeight,
      lastMessageTop: lastLearnerTop(el),
      scrollTop: el.scrollTop,
    })
    // Never back up: the learner may have read on past the target.
    if (target > el.scrollTop) moveTo(el, target)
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
      // A chat the learner scrolled up does not move. Read here and not from
      // the last scroll event, which may not have come yet.
      if (after < height && el.scrollHeight - height - el.scrollTop <= 1)
        moveTo(
          el,
          keepOnShrink({
            before: height,
            after,
            content: el.scrollHeight,
            scrollTop: el.scrollTop,
            lastMessageTop: lastLearnerTop(el),
            // One who has read on past the target keeps the bottom edge instead.
            following:
              writingRef.current &&
              following.current &&
              el.scrollTop <= lastLearnerTop(el) + 1,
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
    // At the end the learner has not scrolled up: an area that grew, or less
    // to show, moved the page.
    const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 1
    if (!atEnd && stopsFollowing(lastTop.current, el.scrollTop))
      following.current = false
    lastTop.current = el.scrollTop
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
          {entries.length < PART && (
            <p className="text-sm leading-relaxed font-semibold">
              {w["today.whatDoYouWantTo"]}
            </p>
          )}
          <ChatEntries
            chatId={chatId}
            entries={shown}
            zone={zone}
            now={now}
            cut={cut}
          >
            {writing && !cut && (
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
                  onClick={retry}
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
        {cut && (
          <p className="mb-2 pl-1 text-xs leading-[18px]">
            {w["underBox.cantReachPlatoWhatYou"]}
          </p>
        )}
        {refusal && (
          <p
            role="status"
            data-slot="chat-refused"
            className="mb-2 pl-1 text-xs leading-[18px]"
          >
            {refusalLine(w, refusal)}
          </p>
        )}
        <ChatBox
          add={<AddPictures onAdd={add} />}
          pictures={
            pictures.length > 0 && (
              <BoxPictures pictures={pictures} onRemove={remove} />
            )
          }
          waits={waits}
          onPaste={(e) => {
            const files = pastedFiles(e.clipboardData)
            if (!files.length) return
            e.preventDefault()
            add(files)
          }}
          draft={draft}
          stops={writing || sending}
          off={cut || (sending && !writing)}
          onChange={setDraft}
          onSend={() => {
            changed()
            void send()
          }}
          onStop={stop}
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
