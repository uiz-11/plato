"use client"

// Resume Read (FR-012, L4): the Read unit follows the brief's section the
// learner has reached, saves it as a draft, and opens there next time.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react"

import { saveDraft } from "@/app/actions/player"
import { daysBetween, learningDay } from "@/lib/engine/day"
import { cn } from "@/lib/utils"

import {
  chooseDraft,
  parseReadPlace,
  readSectionReached,
  resumeWords,
  type DraftCopy,
} from "./logic"
import {
  forgetLocalDraft,
  readLocalDraft,
  usePlayer,
  writeLocalDraft,
} from "./runtime"

/** The end of the section before stays in view above the resumed one (L4, D24). */
export const RESUME_GAP_PX = 48

/** How long the section stays put before it is sent to the server (D22). */
export const READ_PLACE_DEBOUNCE_MS = 1000

const SECTION = '[data-slot="brief-section"]'

interface ReadPlace {
  /** The heading Read resumed at, which gets the picking-up line (D24). */
  resumeAt: HTMLElement | null
  /** How many learning days ago the learner stopped there (v1.6 FR-009). */
  daysAgo: number
  fromStart: () => void
}

const ReadPlaceContext = createContext<ReadPlace | null>(null)
export const ReadPlaceProvider = ReadPlaceContext.Provider

/**
 * A brief's `##` heading in the Read unit: a section (D20). Elsewhere (the
 * look-back, the brief sheets) the brief keeps its plain heading.
 */
export function SectionHeading({ className, ...p }: ComponentProps<"h2">) {
  const place = useContext(ReadPlaceContext)
  const [el, setEl] = useState<HTMLHeadingElement | null>(null)
  const here = place !== null && el !== null && place.resumeAt === el
  return (
    <>
      {here ? (
        <ResumeLine daysAgo={place.daysAgo} fromStart={place.fromStart} />
      ) : null}
      <h2
        ref={setEl}
        tabIndex={-1}
        data-slot="brief-section"
        className={cn(
          "mt-8 mb-3 scroll-mt-20 text-lg font-semibold outline-none",
          className
        )}
        {...p}
      />
    </>
  )
}

/**
 * "Picking up where you stopped · Read from the start" (L4, D24–D25), or how
 * many days ago that was (v1.6 FR-009).
 */
function ResumeLine({
  daysAgo,
  fromStart,
}: {
  daysAgo: number
  fromStart: () => void
}) {
  return (
    <p
      data-slot="read-resume"
      className="mt-8 -mb-6 text-xs text-muted-foreground"
    >
      {resumeWords(daysAgo)} ·{" "}
      <button
        type="button"
        onClick={fromStart}
        className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4 md:min-h-0"
      >
        Read from the start
      </button>
    </p>
  )
}

function sections(article: HTMLElement | null): HTMLElement[] {
  return article ? [...article.querySelectorAll<HTMLElement>(SECTION)] : []
}

/** Whether the page is scrolled to its end (D21). */
function pageAtEnd(): boolean {
  return (
    window.scrollY + window.innerHeight >=
    document.documentElement.scrollHeight - 1
  )
}

/** The section reached now, by D21; `endRule` false leaves out its end rule. */
function reachedNow(
  article: HTMLElement | null,
  endRule: boolean
): number | null {
  const header = document.querySelector('[data-slot="player-header"]')
  const top = header ? header.getBoundingClientRect().bottom : 0
  const line = top + (window.innerHeight - top) / 3
  // Called on scroll, so the page can scroll (D21).
  return readSectionReached(
    sections(article).map((h) => h.getBoundingClientRect().top),
    line,
    endRule && pageAtEnd()
  )
}

/**
 * Follows and saves the section reached (D21–D23), and finds where Read
 * resumes (D24). `done()` stops it for **Done reading**, `undone()` starts it
 * again if that event does not go through, and `forget()` drops the local copy
 * once it is applied.
 */
export function useReadPlace(
  key: string,
  server: DraftCopy | null,
  timeZone: string,
  article: RefObject<HTMLElement | null>
) {
  const player = usePlayer()
  // The runtime object changes with `busy` and `saving`; the listeners below
  // stay put, so a pending save keeps its debounce.
  const runtime = useRef(player)
  useEffect(() => {
    runtime.current = player
  }, [player])
  const [resumeAt, setResumeAt] = useState<HTMLElement | null>(null)
  const [daysAgo, setDaysAgo] = useState(0)
  const last = useRef<DraftCopy | null>(null)
  const pending = useRef<DraftCopy | null>(null)
  const timer = useRef<number | null>(null)
  const stopped = useRef(false)
  /**
   * After a resume scroll that stopped at the end of the page, until the page
   * leaves its end: the end rule would read the last section there, which is
   * not a place the learner chose (D24).
   */
  const settled = useRef(false)
  /** Whether the learner scrolled since Read opened or was last left (v1.6 D60). */
  const scrolled = useRef(false)
  /** The page's offset and size when it was last at rest (v1.6 D60). */
  const rest = useRef({ y: 0, height: 0, width: 0 })
  const atRest = useCallback(() => {
    rest.current = {
      y: window.scrollY,
      height: document.documentElement.scrollHeight,
      width: window.innerWidth,
    }
  }, [])
  /** A save `done()` cancelled, for `undone()` to put back. */
  const cancelled = useRef<DraftCopy | null>(null)

  const flush = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    const copy = pending.current
    pending.current = null
    if (copy)
      saveDraft(copy).catch(() => {
        // Kept locally, and sent with ×.
      })
  }, [])

  /**
   * Keeps the place with the time of this scroll (v1.6 D61). The server gets
   * it 1 s after the section last changed, and at most once a second while
   * the learner scrolls within it.
   */
  const record = useCallback(
    (text: string) => {
      if (stopped.current) return
      const moved = text !== last.current?.text
      const copy = { key, text, updatedAt: Date.now() }
      last.current = copy
      runtime.current.setDraft(copy)
      writeLocalDraft(copy)
      pending.current = copy
      if (timer.current !== null) {
        if (!moved) return
        window.clearTimeout(timer.current)
      }
      timer.current = window.setTimeout(flush, READ_PLACE_DEBOUNCE_MS)
    },
    [key, flush]
  )

  /**
   * Leaving Read sends what is not sent yet, with the time of its scroll: a
   * page left open must not pass for the latest place (v1.6 D61).
   */
  const leave = useCallback(() => {
    if (stopped.current) return
    scrolled.current = false
    flush()
  }, [flush])

  // Where to open: the newer of the local and the server copy (D22, D24).
  useLayoutEffect(() => {
    const best = chooseDraft(readLocalDraft(key), server)
    if (!best) return
    last.current = best
    runtime.current.setDraft(best)
    const all = sections(article.current)
    const n = parseReadPlace(best.text, all.length)
    if (n === null) return
    // Restoring the saved place after hydration: localStorage is not
    // readable during the server render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResumeAt(all[n])
    // Chosen once, so the line keeps its words while it shows (v1.6 D62).
    setDaysAgo(
      daysBetween(
        learningDay(best.updatedAt, timeZone),
        learningDay(Date.now(), timeZone)
      )
    )
    // Only on mount: later server props are this place coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Read sets the scroll itself: a reload must not restore the old offset
  // after the resume scroll (D24).
  useEffect(() => {
    const was = history.scrollRestoration
    history.scrollRestoration = "manual"
    return () => {
      history.scrollRestoration = was
    }
  }, [])

  // Open at the section, its line above it, at once (D24).
  useLayoutEffect(() => {
    if (!resumeAt) return
    const line =
      article.current?.querySelector('[data-slot="read-resume"]') ?? resumeAt
    const header = document.querySelector('[data-slot="player-header"]')
    const below = header ? header.getBoundingClientRect().bottom : 0
    window.scrollTo({
      top:
        line.getBoundingClientRect().top +
        window.scrollY -
        below -
        RESUME_GAP_PX,
    })
    settled.current = pageAtEnd()
    atRest()
    if (runtime.current.arrived()) resumeAt.focus({ preventScroll: true })
    // Only when the resume heading is found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeAt])

  useEffect(() => {
    const onScroll = () => {
      if (runtime.current.isLookingBack()) return
      const was = rest.current
      atRest()
      if (!scrolled.current) {
        const { y, height, width } = rest.current
        // The resume scroll; the browser making up for a late image or a
        // turned phone; a taller window reaching the end of the page.
        if (
          y === was.y ||
          height !== was.height ||
          width !== was.width ||
          (y < was.y && pageAtEnd())
        )
          return
        scrolled.current = true
      }
      if (settled.current && !pageAtEnd()) settled.current = false
      const n = reachedNow(article.current, !settled.current)
      record(n === null ? "" : String(n))
    }
    const onHidden = () => {
      if (document.visibilityState === "hidden") leave()
    }
    atRest()
    const sizes = new ResizeObserver(atRest)
    sizes.observe(document.body)
    window.addEventListener("scroll", onScroll, { passive: true })
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      sizes.disconnect()
      window.removeEventListener("scroll", onScroll)
      document.removeEventListener("visibilitychange", onHidden)
    }
  }, [article, record, leave, atRest])

  // Leaving Read another way (×, ⋯ Mark as skipped) keeps the place (D23).
  useEffect(() => leave, [leave])

  /** **Done reading**: nothing more is saved (D23). */
  const done = useCallback(() => {
    stopped.current = true
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    cancelled.current = pending.current
    pending.current = null
    runtime.current.clearDraft(key)
  }, [key])

  /** **Done reading** did not go through: Read goes on saving. */
  const undone = useCallback(() => {
    stopped.current = false
    if (last.current) runtime.current.setDraft(last.current)
    pending.current = cancelled.current
    cancelled.current = null
    flush()
  }, [flush])

  const forget = useCallback(() => forgetLocalDraft(key), [key])

  /** **Read from the start** (D25): the title, scrolled to and focused. */
  const fromStart = useCallback(() => {
    window.scrollTo({ top: 0 })
    article.current
      ?.querySelector<HTMLElement>("h1")
      ?.focus({ preventScroll: true })
  }, [article])

  return { resumeAt, daysAgo, fromStart, done, undone, forget }
}
