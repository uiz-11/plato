"use client"

// A subject's chat (v3 plan: The chat page; wireframes A and B): the messages,
// the box, and the stream that keeps them current.

import { ArrowDownIcon, ChevronLeftIcon } from "lucide-react"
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

import { SubjectMenu } from "@/components/plato/subject-menu"
import { useLessonStream } from "@/components/plato/teacher/use-lesson-stream"
import {
  usePresence,
  type PresenceOf,
} from "@/components/plato/teacher/use-presence"
import { useLanguage, useWords } from "@/components/plato/words"
import { PART } from "@/lib/teacher/limits"
import { skipRefresh } from "@/lib/chat/deleting"
import { draftStore } from "@/lib/chat/draft-store"
import {
  followTarget,
  keepOnShrink,
  showing,
  spaceFor,
  stopsFollowing,
} from "@/lib/chat/follow"
import { foldsOf } from "@/lib/chat/options"
import { forgetLesson, markOpen, saveName } from "@/lib/chat/gone"
import {
  lastEntryId,
  pageReducer,
  type PageAction,
} from "@/lib/chat/page-state"
import { leaveTodayMessage } from "@/lib/chat/today-message"
import { followKeyboard, whenStill } from "@/lib/phone-keyboard"

import { AddPictures, BoxPictures, refusalLine } from "./box-pictures"
import { ChatBox } from "./chat-box"
import { CHAT_BAR, ChatHeader } from "./chat-header"
import { ChatEntries, WHO } from "./chat-entries"
import { failureLine, type ChatEntry, type ChatState } from "./chat-view"
import { FoldSpace } from "./fold-space"
import { withSpoken } from "./spoken"
import { pastedFiles, useBoxPictures } from "./use-box-pictures"
import { BASE, gone, useChatSend } from "./use-chat-send"
import { useEarlier } from "./use-earlier"
import { useSkipFar } from "./use-skip-far"
import { useVoice, voiceLine } from "./use-voice"

/** From the finger's lifting to its click, at most. */
const CLICK_WITHIN_MS = 300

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
      {["bg-foreground", "bg-foreground/70", "bg-foreground/40"].map(
        (tone, i) => (
          <i
            key={tone}
            // One after another.
            style={{ animationDelay: `${i * 0.2}s` }}
            className={`size-[7px] rounded-full motion-safe:animate-pulse ${tone}`}
          />
        )
      )}
    </div>
  )
}

export interface ChatPageProps {
  chatId: string
  entries: ChatEntry[]
  state: ChatState
  zone: string
  subjectId: string
}

/**
 * Where following stops: the learner's last message at the top, or, of one
 * taller than half the chat, its end at half the height (wireframes B).
 */
function followStop(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('[data-entry="learner"]')
  const mine = all[all.length - 1]
  return mine
    ? Math.max(
        mine.offsetTop,
        mine.offsetTop + mine.offsetHeight - el.clientHeight / 2
      )
    : el.scrollHeight
}

/** Where the page is, never past an end: an iPhone's bounce goes past one. */
const reached = (el: HTMLElement) =>
  Math.max(0, Math.min(el.scrollTop, el.scrollHeight - el.clientHeight))

/** What holds the question in place once its options have folded (D41). */
interface Hold {
  /** The first entry on the page at the last look. */
  first: Element | null
  /** The position held: from the fold, or where the learner scrolled since. */
  top: number
  /** The area's height as last seen. */
  window: number
  /** Held for a chat at its end. */
  atEnd: boolean
  folded: boolean
}

export function ChatPage({
  chatId,
  entries,
  state,
  zone,
  subjectId,
}: ChatPageProps) {
  const language = useLanguage()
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
    // Not for the delete this page itself asked for (v2.3 D26).
    if (left.current || skipRefresh()) return
    left.current = true
    forgetLesson(chatId)
    leaveTodayMessage(w["today.deletedElsewhere"])
    window.location.replace("/")
  }, [chatId, w])

  useEffect(() => markOpen(chatId), [chatId])
  // For the frame the browser's forward shows (v3.2 plan: Changing pages).
  useEffect(
    () => saveName(chatId, page.state.subjectName),
    [chatId, page.state.subjectName]
  )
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
  const insertDraft = useCallback(
    (spoken: string) => setDraft(withSpoken(store.get(), spoken)),
    [setDraft, store]
  )
  const { callId, writing } = page.state
  const { sending, send, press, pressing, sentIds, stop, retry } = useChatSend({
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
  const voice = useVoice({
    chatId,
    cut,
    insert: insertDraft,
    onDeleted,
    onLost,
  })
  // Of the lines above the box the latest shows (v3.1 wireframes D).
  const { reason, silent } = voice.view
  const voiceChanged = voice.changed
  useEffect(() => {
    if (reason || silent) changed()
  }, [changed, reason, silent])
  useEffect(() => {
    if (refusal) voiceChanged()
  }, [refusal, voiceChanged])

  // Following the answer, never past the learner's last message; and a chat at
  // its end stays there when the area gets shorter, as for the keyboard.
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => followKeyboard(), [])
  const following = useRef(true)
  const placed = useRef(false)
  const lastTop = useRef(0)
  // Empty space under the last message, which keeps the question in place once
  // its options have folded (v3.2 D40 to D42).
  const space = useRef<HTMLDivElement>(null)
  const held = useRef<Hold | null>(null)
  // The area's height with the keyboard closed: the most it has been at this
  // width.
  const tall = useRef({ width: 0, height: 0 })
  const measure = (el: HTMLElement) => {
    if (el.clientWidth !== tall.current.width)
      tall.current = { width: el.clientWidth, height: el.clientHeight }
    else tall.current.height = Math.max(tall.current.height, el.clientHeight)
  }
  // The chat's height without it: what follows and scrolls goes by this.
  const natural = (el: HTMLElement) =>
    el.scrollHeight - (space.current?.offsetHeight ?? 0)
  // The learner's newest message: a new one is followed again. Earlier ones
  // loaded above are not new.
  const lastMine = shown.findLast((e) => e.who === "learner")?.id
  const seenMine = useRef(lastMine)
  // What this page sent or pressed is brought into view. Another device's
  // message is so only for a chat at its end (D42).
  const own = useCallback(
    (atEnd: boolean) => {
      const id = shown.findLast((e) => e.who === "learner")?.clientId
      return atEnd || (!!id && sentIds.current.has(id))
    },
    [shown, sentIds]
  )
  const wasAtEnd = useRef(true)
  // More than 24 of the chat is below the screen (wireframes B).
  const [below, setBelow] = useState(false)
  // Not while the phone's keyboard is moving (v3.1 D120).
  const see = useCallback((el: HTMLElement) => {
    whenStill(() => setBelow(natural(el) - el.clientHeight - el.scrollTop > 24))
  }, [])
  const moveTo = useCallback(
    (el: HTMLElement, top: number) => {
      el.scrollTop = top
      lastTop.current = el.scrollTop
      if (held.current) held.current.top = el.scrollTop
      see(el)
    },
    [see]
  )
  // The answer is over once a teacher's message is the last and none comes.
  const over = useRef(false)
  useLayoutEffect(() => {
    over.current = !writing && shown[shown.length - 1]?.who === "teacher"
  }, [shown, writing])
  /** The learner's last message. */
  const lastSaid = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLElement>('[data-entry="learner"]')].pop()
  /** Holds the place (D41). */
  /** Adds to the place held what `useEarlier` moves for messages added above. */
  const movedDown = useCallback(
    (el: HTMLElement, top: number) => {
      const from = el.scrollTop
      el.scrollTop = top
      lastTop.current = el.scrollTop
      if (held.current) held.current.top += el.scrollTop - from
      see(el)
    },
    [see]
  )
  const keep = useCallback(
    (el: HTMLElement) => {
      const hold = held.current
      const under = space.current
      if (!hold || !under) return
      measure(el)
      const height = el.clientHeight
      // A scroll of the learner's own that is not heard of yet. A browser only
      // pulls the position up, and leaves it at the end, or with a new window.
      if (
        height === hold.window &&
        Math.abs(el.scrollTop - lastTop.current) >= 1 &&
        (el.scrollTop > lastTop.current ||
          el.scrollHeight - height - el.scrollTop > 1)
      ) {
        hold.top = reached(el)
        hold.atEnd = false
      }
      hold.window = height
      // Earlier messages are on the page and `useEarlier` has not moved yet: the
      // space stays as it is, or the page could not go down as far as they are
      // high.
      const first = el.querySelector("[data-id]")
      const above = hold.first && hold.first !== first
      hold.first = first
      if (above) return
      const content = natural(el)
      // A chat followed at its end goes down for the space used up, no further
      // than following does. The place held goes only as far as the window
      // with the keyboard closed needs, so it comes back to that.
      const follows = hold.atEnd && following.current
      const stop = followStop(el)
      if (follows)
        hold.top = Math.max(
          hold.top,
          Math.min(content - tall.current.height, stop)
        )
      const top =
        follows && height < tall.current.height
          ? Math.max(hold.top, Math.min(content - height, stop))
          : hold.top
      under.style.height = `${spaceFor(hold.top, height, content)}px`
      if (Math.abs(el.scrollTop - top) >= 1) el.scrollTop = top
      lastTop.current = el.scrollTop
      // Used up: with the answer over it does not come back.
      if (
        hold.folded &&
        over.current &&
        content >= hold.top + tall.current.height
      )
        held.current = null
      see(el)
    },
    [see]
  )
  const changedPage = useCallback(
    (top: number, atEnd: boolean, folded: boolean, ended: boolean) => {
      const el = area.current
      if (!el) return
      wasAtEnd.current = atEnd
      if (folded) {
        measure(el)
        // A send or press of this page noted the place before the keyboard
        // could close; else it is where the page was just before.
        const noted = held.current
        const hold = {
          first: null,
          top: noted?.top ?? top,
          window: el.clientHeight,
          atEnd: !!noted || atEnd,
          folded: true,
        }
        held.current = hold
        over.current = false
        const mine = lastSaid(el)
        if (mine && own(atEnd)) {
          const seen = showing(
            hold.top,
            el.clientHeight,
            mine.offsetTop,
            mine.offsetTop + mine.offsetHeight
          )
          // With the keyboard open, going down is `keep`'s, for that long.
          hold.top =
            noted && el.clientHeight < tall.current.height
              ? Math.min(hold.top, seen)
              : seen
        }
      } else if (
        ended &&
        !held.current &&
        natural(el) - el.clientHeight < top - 0.5
      ) {
        // The dots went from the end of the chat and the page would drop by
        // their row: it stays, over the same blank space (#393).
        measure(el)
        held.current = {
          first: null,
          top,
          window: el.clientHeight,
          atEnd: true,
          folded: true,
        }
        over.current = true
      }
      keep(el)
    },
    [keep, own]
  )
  const folds = useMemo(() => foldsOf(shown), [shown])
  const newest = shown.findLast((e) => e.kind === "options")
  const openOptions = newest && !folds.get(newest.id) ? newest.id : null
  /** A send or press is about to fold the options of a chat at its end. */
  const holdPlace = () => {
    const el = area.current
    // Noted already, as the finger came down on Send: an iPhone takes the
    // focus from the box before the click, and the chat is pulled by 8.
    if (!el || openOptions === null) return
    if (held.current && !held.current.folded) return
    if (natural(el) - el.clientHeight - el.scrollTop <= 1)
      held.current = {
        first: el.querySelector("[data-id]"),
        top: el.scrollTop,
        window: el.clientHeight,
        atEnd: true,
        folded: false,
      }
  }
  // What was held before the finger came down on Send, until the click.
  const beforeSend = useRef<{ was: Hold | null } | null>(null)
  const sendDown = () => {
    const was = held.current
    holdPlace()
    if (held.current !== was) beforeSend.current = { was }
  }
  // The finger slid off: no click comes, and nothing may stay noted, or a
  // closing keyboard would leave a blank under the chat.
  const sendUp = () => {
    setTimeout(() => {
      const noted = beforeSend.current
      if (!noted) return
      beforeSend.current = null
      held.current = noted.was
      const el = area.current
      if (noted.was && el) keep(el)
      else if (space.current) space.current.style.height = ""
    }, CLICK_WITHIN_MS)
  }
  // It was not taken: nothing folds.
  useEffect(() => {
    if (sending || writing || openOptions === null) return
    if (!held.current || held.current.folded) return
    held.current = null
    if (space.current) space.current.style.height = ""
  }, [sending, writing, openOptions])
  // Before what places the page: new messages have their heights by then.
  useSkipFar(area, shown)
  const earlier = useEarlier({
    chatId,
    entries: page.entries,
    areaRef: area,
    dispatch,
    moveTo: movedDown,
  })
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    if (lastMine !== seenMine.current) {
      seenMine.current = lastMine
      following.current = own(wasAtEnd.current)
    }
    // A chat opens at its latest messages (FR-002).
    if (!placed.current) {
      placed.current = true
      moveTo(el, el.scrollHeight)
      return
    }
    if (!following.current) return see(el)
    const target = followTarget({
      window: el.clientHeight,
      // The space never takes the end past where the page is (D42).
      content: el.scrollHeight,
      lastMessageTop: followStop(el),
      scrollTop: el.scrollTop,
    })
    // Never back up: the learner may have read on past the target.
    // A fraction of a pixel is not worth a move.
    if (target > el.scrollTop + 1) moveTo(el, target)
    else see(el)
  }, [shown, lastMine, writing, moveTo, see, own])
  const writingRef = useRef(writing)
  useEffect(() => {
    writingRef.current = writing
  }, [writing])
  useEffect(() => {
    const el = area.current
    if (!el) return
    let height = el.clientHeight
    measure(el)
    const observer = new ResizeObserver(() => {
      const after = el.clientHeight
      measure(el)
      // A chat the learner scrolled up does not move. Read here and not from
      // the last scroll event, which may not have come yet.
      if (held.current) keep(el)
      else if (after < height && el.scrollHeight - height - el.scrollTop <= 1)
        moveTo(
          el,
          keepOnShrink({
            before: height,
            after,
            content: el.scrollHeight,
            scrollTop: el.scrollTop,
            lastMessageTop: followStop(el),
            // One who has read on past the target keeps the bottom edge instead.
            following:
              writingRef.current &&
              following.current &&
              el.scrollTop <= followStop(el) + 1,
          })
        )
      height = after
      see(el)
    })
    observer.observe(el)
    // And what is in it: opening a folded line, or a picture that comes.
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [keep, moveTo, see])
  // The phone app's keyboard lays the chat out at another height and looks
  // where things are at once, so this places it before the observer would
  // (v3.1 D120). It may be asked several times in one move.
  useEffect(() => {
    const el = area.current
    if (!el) return
    const laidOut = (event: Event) => {
      if (held.current) keep(el)
      else if ((event as CustomEvent<{ follow: boolean }>).detail.follow)
        moveTo(el, el.scrollHeight)
    }
    el.addEventListener("plato:laid-out", laidOut)
    return () => el.removeEventListener("plato:laid-out", laidOut)
  }, [keep, moveTo])
  const onScroll = () => {
    const el = area.current
    if (!el) return
    see(el)
    earlier.near()
    wasAtEnd.current = natural(el) - el.clientHeight - el.scrollTop <= 24
    // A scroll to where Plato put the page is not the learner's.
    if (el.scrollTop === lastTop.current) return
    const down = el.scrollTop > lastTop.current
    markActive()
    // At the end the learner has not scrolled up: an area that grew, or less
    // to show, moved the page.
    const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 1
    if (!atEnd && stopsFollowing(lastTop.current, el.scrollTop))
      following.current = false
    lastTop.current = el.scrollTop
    // The learner's own scroll: that is the place to hold now.
    const hold = held.current
    if (!hold) return
    // With another height than last seen, the browser moved the page: put it
    // back. The observer says nothing of a height that came and went in a frame.
    if (el.clientHeight !== hold.window) return keep(el)
    hold.atEnd = atEnd
    // At the end, only a scroll down is the learner's: a browser pulls up.
    if (!atEnd || down) {
      hold.top = reached(el)
      keep(el)
    }
  }

  const last = shown[shown.length - 1]
  const failed = !writing && page.state.failure !== null
  // An option can be pressed when a message can be sent (v3.2 FR-002).
  const { phase } = voice.view
  const canPress =
    !cut &&
    !sending &&
    !writing &&
    !waits &&
    phase !== "listening" &&
    phase !== "making"
  const pressOption =
    useRef<(entry: number, index: number | null) => void>(null)
  useLayoutEffect(() => {
    pressOption.current = (entry, index) => {
      holdPlace()
      // The lines above the box that Send takes away.
      changed()
      voiceChanged()
      void press(entry, index)
    }
  })
  const onPress = useCallback(
    (entry: number, index: number | null) =>
      pressOption.current?.(entry, index),
    []
  )

  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <ChatHeader
        name={name}
        menu={
          <SubjectMenu
            id={subjectId}
            name={name}
            about={
              <>
                {w["subjects.itsChatAndPictures"]}
                {/* In Chinese the second sentence stays whole: it goes to a line
                  of its own when it does not fit after the first. */}
                {language === "en" ? (
                  <> {w["subjects.memoryNotAffected"]}</>
                ) : (
                  <span className="inline-block">
                    {w["subjects.memoryNotAffected"]}
                  </span>
                )}
              </>
            }
            page={`/chat/${chatId}`}
            list="/"
            className="size-11"
          />
        }
      />
      <div
        ref={area}
        onScroll={onScroll}
        data-slot="chat-entries"
        // Plato keeps the place itself when messages are added above: not
        // every browser does.
        // The keyboard scrolls the chat from here.
        tabIndex={0}
        className="relative min-h-0 flex-1 overflow-y-auto outline-none [overflow-anchor:none] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <div className="relative mx-auto flex max-w-2xl flex-col gap-4 p-5">
          {/* In the column's own margin, so that showing it moves nothing. */}
          {(earlier.loading || earlier.failed) && (
            <p
              data-slot="chat-earlier"
              className="absolute inset-x-0 top-0.5 text-center text-xs leading-4 text-muted-foreground"
            >
              {earlier.loading ? (
                w["names.loading"]
              ) : (
                <RetryLine
                  line={w["chat.couldntLoadEarlier"]}
                  // At the very top of the chat: its touch area goes down.
                  area="after:top-[-2px]"
                  onRetry={earlier.retry}
                />
              )}
            </p>
          )}
          {/* The first line of a chat, while its start is on the page. */}
          {earlier.start && (
            <p className="text-sm leading-relaxed font-semibold">
              {w["today.whatDoYouWantTo"]}
            </p>
          )}
          <FoldSpace
            area={area}
            open={openOptions}
            dots={writing && !cut}
            onChange={changedPage}
          >
            <ChatEntries
              chatId={chatId}
              entries={shown}
              zone={zone}
              now={now}
              cut={cut}
              canPress={canPress}
              pressing={pressing}
              onPress={onPress}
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
                  <RetryLine
                    line={failureLine(w, page.state, now, zone)}
                    onRetry={retry}
                  />
                </p>
              )}
            </ChatEntries>
          </FoldSpace>
        </div>
        <div ref={space} data-slot="chat-space" />
      </div>
      <div data-slot="chat-bar" className={CHAT_BAR}>
        {cut && (
          <p className="mb-2 pl-1 text-xs leading-[18px]">
            {w["underBox.cantReachPlatoWhatYou"]}
          </p>
        )}
        {/* A line about pictures takes the place of the one on nobody heard. */}
        {!cut && (reason || (silent && !refusal)) && (
          <p
            role="status"
            data-slot="chat-voice-reason"
            className="mb-2 pl-1 text-xs leading-[18px]"
          >
            {reason ? voiceLine(w, reason) : w["chat.noSoundYet"]}
          </p>
        )}
        {!cut && refusal && (
          <p
            role="status"
            data-slot="chat-refused"
            className="mb-2 pl-1 text-xs leading-[18px]"
          >
            {refusalLine(w, refusal)}
          </p>
        )}
        <div className="relative">
          {below && (
            <button
              type="button"
              aria-label={w["names.latestMessages"]}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                const el = area.current
                if (!el) return
                following.current = true
                moveTo(el, el.scrollHeight)
              }}
              // 44 to touch, 32 drawn: 10 above the box, in line with its right.
              className="group absolute -top-12 -right-1.5 flex size-11 items-center justify-center rounded-full outline-none"
            >
              <span className="flex size-8 items-center justify-center rounded-full border bg-background shadow-sm group-focus-visible:ring-3 group-focus-visible:ring-ring/50">
                <ArrowDownIcon className="size-4" />
              </span>
            </button>
          )}
          <ChatBox
            add={
              <AddPictures
                onAdd={(files) => {
                  voiceChanged()
                  add(files)
                }}
              />
            }
            pictures={
              pictures.length > 0 && (
                <BoxPictures
                  pictures={pictures}
                  onRemove={(id) => {
                    voiceChanged()
                    remove(id)
                  }}
                />
              )
            }
            waits={waits}
            onPaste={(e) => {
              const files = pastedFiles(e.clipboardData)
              if (!files.length) return
              e.preventDefault()
              voiceChanged()
              add(files)
            }}
            voice={voice.view}
            voiceOff={cut}
            onVoice={() => {
              changed()
              voice.press()
            }}
            spoken={voice.spoken}
            onWord={voice.onWord}
            draft={draft}
            stops={writing || sending}
            off={cut || (sending && !writing)}
            onChange={(text) => {
              voiceChanged()
              setDraft(text)
            }}
            onSendDown={sendDown}
            onSendUp={sendUp}
            onSend={() => {
              beforeSend.current = null
              holdPlace()
              changed()
              voiceChanged()
              void send()
            }}
            onStop={stop}
          />
        </div>
      </div>
    </div>
  )
}

/** "Reason · Try again": the words after the last dot are the button. */
function RetryLine({
  line,
  onRetry,
  area = "after:top-1/2 after:-translate-y-1/2",
}: {
  line: string
  onRetry: () => void
  /** Where its 44 px touch area stands. */
  area?: string
}) {
  const at = line.lastIndexOf(" · ") + 3
  return (
    <>
      {line.slice(0, at)}
      <button
        type="button"
        onClick={onRetry}
        // 44 by 44 at least, also around the two characters of 重试.
        className={`relative rounded-sm whitespace-nowrap underline underline-offset-4 focus-ring after:absolute after:left-1/2 after:h-11 after:w-[calc(100%+8px)] after:min-w-11 after:-translate-x-1/2 after:content-[''] ${area}`}
      >
        {line.slice(at)}
      </button>
    </>
  )
}
