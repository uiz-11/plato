"use client"

// The lesson's page: the entries, the box, the stream that keeps them current
// (v2 plan: A turn; wireframes A and B; decisions D15 to D24).

import { XIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { draftKey, idFor, type SendId } from "@/lib/tutor/draft"
import { draftStore } from "@/lib/tutor/draft-store"
import { forgetLesson, isGone, markOpen } from "@/lib/tutor/gone"
import { goToToday } from "@/lib/tutor/today-message"
import { followTarget, keepOnShrink, stopsFollowing } from "@/lib/tutor/follow"
import {
  boxView,
  hasText,
  lastEntryId,
  pageReducer,
  type EntryView,
  type StateView,
} from "@/lib/tutor/page-state"

import { Entry } from "./entries"
import { LessonBox } from "./lesson-box"
import { useLessonStream } from "./use-lesson-stream"
import { usePresence } from "./use-presence"
import { lessonHeader } from "@/lib/tutor/title"
import { langOf } from "@/lib/words/lang"
import { CitesContext } from "./source-mark"
import { useWords } from "@/components/plato/words"

export interface LessonPageProps {
  lessonId: string
  entries: EntryView[]
  state: StateView
}

const sendIdKey = (lessonId: string) => `${draftKey(lessonId)}.send`

function readSendId(lessonId: string): SendId | null {
  try {
    const raw = sessionStorage.getItem(sendIdKey(lessonId))
    return raw ? (JSON.parse(raw) as SendId) : null
  } catch {
    return null
  }
}

async function post(lessonId: string, action: string, body: unknown) {
  return fetch(`/api/lessons/${encodeURIComponent(lessonId)}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

export function LessonPage({ lessonId, entries, state }: LessonPageProps) {
  const w = useWords()
  const router = useRouter()
  const [page, dispatch] = useReducer(pageReducer, {
    entries,
    state,
    lost: false,
  })
  const pageRef = useRef(page)
  useEffect(() => {
    pageRef.current = page
  })

  // The subject was deleted elsewhere (v2.3 D44): once, this device forgets the
  // lesson's text, and the page goes to Today with the message. Keys typed
  // after that write nothing back.
  const left = useRef(false)
  const onDeleted = useCallback(() => {
    if (left.current) return
    left.current = true
    forgetLesson(lessonId)
    goToToday(router, w["today.deletedElsewhere"])
  }, [lessonId, router, w])

  // This tab had the lesson open: its not-found page, on a reload after the
  // delete, shows the message instead (v2.3 D45, D46).
  useEffect(() => {
    if (lessonId !== "new") markOpen(lessonId)
  }, [lessonId])

  useLessonStream(
    lessonId,
    useCallback(() => lastEntryId(pageRef.current.entries), []),
    dispatch,
    onDeleted
  )

  // The learner is there: signs go to the server while they do things (D92),
  // and a move to another page of Plato leaves the lesson (D96).
  const markActive = usePresence(lessonId, !page.state.ended, onDeleted)

  // Gone from an ended lesson, or one the tutor closed, the unsent text is gone
  // too (D18, D96). A reload is not leaving: it runs no cleanup, so the text stays.
  useEffect(
    () => () => {
      const s = pageRef.current.state
      if (s.ended || s.closed) draftStore(lessonId).set("")
    },
    [lessonId]
  )

  // Text not sent is kept on this device for this lesson (D18).
  const store = useMemo(() => draftStore(lessonId), [lessonId])
  const draft = useSyncExternalStore(store.subscribe, store.get, () => "")
  const setDraft = useCallback(
    (text: string) => {
      if (!left.current) store.set(text)
    },
    [store]
  )
  const [sending, setSending] = useState(false)

  const view = boxView({
    state: page.state,
    lost: page.lost,
    draft,
    sending,
  })

  const send = useCallback(async () => {
    const text = store.get()
    if (!hasText(text) || sending) return
    const sid = idFor(readSendId(lessonId), text)
    try {
      sessionStorage.setItem(sendIdKey(lessonId), JSON.stringify(sid))
    } catch {
      // The id is then new each time.
    }
    setSending(true)
    try {
      const res = await post(lessonId, "say", { id: sid.id, text })
      if (await isGone(res)) return onDeleted()
      // Emptied only once the server has saved it, and only if it is still
      // the text that was sent.
      if (res.ok) {
        const answer = (await res.json().catch(() => null)) as {
          lessonId?: string
        } | null
        // Saved: the next message, even with the same words, is a new one.
        try {
          sessionStorage.removeItem(sendIdKey(lessonId))
        } catch {
          // Nothing to remove then.
        }
        if (store.get() === text) store.set("")
        // The first words of a new subject made its lesson: go there (D69).
        if (lessonId === "new" && answer?.lessonId)
          router.replace(`/lesson/${answer.lessonId}`)
      }
    } catch {
      // Not saved: the text stays in the box.
    } finally {
      setSending(false)
    }
  }, [lessonId, onDeleted, router, sending, store])

  const callId = page.state.callId
  const stop = useCallback(() => {
    void post(lessonId, "stop", { callId })
      .then(async (res) => {
        if (await isGone(res)) onDeleted()
      })
      .catch(() => {})
  }, [lessonId, callId, onDeleted])
  const tryAgain = useCallback(() => {
    void post(lessonId, "retry", { callId })
      .then(async (res) => {
        if (await isGone(res)) onDeleted()
      })
      .catch(() => {})
  }, [lessonId, callId, onDeleted])

  // Following the writing, never past the learner's last message (D21).
  const area = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const placed = useRef(false)
  const lastTop = useRef(0)
  const learnerCount = page.entries.filter((e) => e.who === "learner").length
  const seenLearner = useRef(learnerCount)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    if (learnerCount !== seenLearner.current) {
      seenLearner.current = learnerCount
      following.current = true
    }
    if (!placed.current) {
      // A page opened on a lesson rests at the tutor's last question, not at
      // the top of the learner's last message (D21, wireframes B).
      placed.current = true
      const asked = el.querySelectorAll<HTMLElement>('[data-entry="question"]')
      const q = asked[asked.length - 1]
      if (q) {
        const target = Math.min(
          Math.max(0, el.scrollHeight - el.clientHeight),
          Math.max(0, q.offsetTop + q.offsetHeight - el.clientHeight)
        )
        lastTop.current = target
        el.scrollTop = target
        return
      }
    }
    if (!following.current) return
    const mine = el.querySelectorAll<HTMLElement>('[data-entry="learner"]')
    const last = mine[mine.length - 1]
    const target = followTarget({
      window: el.clientHeight,
      content: el.scrollHeight,
      lastMessageTop: last ? last.offsetTop : el.scrollHeight,
      scrollTop: el.scrollTop,
    })
    lastTop.current = target
    el.scrollTop = target
  }, [page.entries, learnerCount])
  // A shorter area, as when the phone's keyboard comes up, keeps its bottom
  // edge, or D21's place while it follows the writing (D169).
  const writing = useRef(false)
  const isWriting = view.row === "writing"
  useEffect(() => {
    writing.current = isWriting
  }, [isWriting])
  useEffect(() => {
    const el = area.current
    if (!el) return
    let height = el.clientHeight
    const observer = new ResizeObserver(() => {
      const now = el.clientHeight
      if (now < height) {
        const mine = el.querySelectorAll<HTMLElement>('[data-entry="learner"]')
        const last = mine[mine.length - 1]
        const target = keepOnShrink({
          before: height,
          after: now,
          content: el.scrollHeight,
          scrollTop: el.scrollTop,
          lastMessageTop: last ? last.offsetTop : el.scrollHeight,
          following: writing.current && following.current,
        })
        lastTop.current = target
        el.scrollTop = target
      }
      height = now
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const onScroll = () => {
    const el = area.current
    if (!el) return
    // A scroll to where Plato put the page is not the learner's.
    if (el.scrollTop !== lastTop.current) markActive()
    if (stopsFollowing(lastTop.current, el.scrollTop)) following.current = false
    lastTop.current = el.scrollTop
  }

  // ✕ leaves at once, with no question asked (wireframes B).
  const leave = () => {
    // The page leaves the lesson when it goes away, whichever way (D96).
    router.push("/")
  }

  const head = lessonHeader(
    w,
    page.state.subjectName,
    page.state.number,
    page.state.started
  )
  return (
    <CitesContext.Provider value={page.state.cites}>
      <div className="flex h-svh flex-col overflow-hidden">
        <header className="flex h-[54px] shrink-0 items-center gap-3 border-b px-4">
          <button
            type="button"
            aria-label={w["names.leaveTheLesson"]}
            onClick={leave}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg focus-ring"
          >
            <XIcon className="size-5" />
          </button>
          <h1 className="flex min-w-0 gap-x-1 text-base font-semibold">
            <span lang={langOf(head.name)} className="min-w-0 truncate">
              {head.name}
            </span>
            {head.rest && (
              <span className="shrink-0 whitespace-nowrap">
                {head.rest.trimStart()}
              </span>
            )}
          </h1>
        </header>
        <div
          ref={area}
          onScroll={onScroll}
          data-slot="lesson-entries"
          className="relative min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-4 px-5 py-5">
            {page.entries.map((e) => (
              <Entry key={e.id} entry={e} />
            ))}
          </div>
        </div>
        <div data-slot="lesson-bar" className="shrink-0 border-t">
          <div className="mx-auto w-full max-w-2xl px-5 py-4">
            <LessonBox
              view={view}
              draft={draft}
              onChange={setDraft}
              onSend={send}
              onStop={stop}
              onTryAgain={tryAgain}
            />
          </div>
        </div>
      </div>
    </CitesContext.Provider>
  )
}
