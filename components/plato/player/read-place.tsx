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
import { cn } from "@/lib/utils"

import {
  chooseDraft,
  parseReadPlace,
  readSectionReached,
  type DraftCopy,
} from "./logic"
import {
  forgetLocalDraft,
  readLocalDraft,
  usePlayer,
  writeLocalDraft,
} from "./runtime"

/** How long the section stays put before it is sent to the server (D22). */
export const READ_PLACE_DEBOUNCE_MS = 1000

const SECTION = '[data-slot="brief-section"]'

interface ReadPlace {
  /** The heading Read resumed at, which gets the picking-up line (D24). */
  resumeAt: HTMLElement | null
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
      {here ? <ResumeLine fromStart={place.fromStart} /> : null}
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

/** "Picking up where you stopped · Read from the start" (L4, D24–D25). */
function ResumeLine({ fromStart }: { fromStart: () => void }) {
  return (
    <p
      data-slot="read-resume"
      className="mt-8 -mb-6 scroll-mt-20 text-xs text-muted-foreground"
    >
      Picking up where you stopped ·{" "}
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

/** The section reached now, by D21. */
function reachedNow(article: HTMLElement | null): number | null {
  const header = document.querySelector('[data-slot="player-header"]')
  const top = header ? header.getBoundingClientRect().bottom : 0
  const line = top + (window.innerHeight - top) / 3
  const doc = document.documentElement
  const scrollable = doc.scrollHeight > window.innerHeight + 1
  const atEnd =
    scrollable && window.scrollY + window.innerHeight >= doc.scrollHeight - 1
  return readSectionReached(
    sections(article).map((h) => h.getBoundingClientRect().top),
    line,
    atEnd
  )
}

/**
 * Follows and saves the section reached (D21–D23), and finds where Read
 * resumes (D24). `done()` stops it for **Done reading**; `forget()` drops the
 * local copy once `read-done` is applied.
 */
export function useReadPlace(
  key: string,
  server: DraftCopy | null,
  article: RefObject<HTMLElement | null>
) {
  const player = usePlayer()
  const [resumeAt, setResumeAt] = useState<HTMLElement | null>(null)
  const last = useRef<string | null>(null)
  const pending = useRef<DraftCopy | null>(null)
  const timer = useRef<number | null>(null)
  const stopped = useRef(false)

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

  const record = useCallback(
    (text: string) => {
      if (stopped.current || text === last.current) return
      last.current = text
      const copy = { key, text, updatedAt: Date.now() }
      player.setDraft(copy)
      writeLocalDraft(copy)
      pending.current = copy
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, READ_PLACE_DEBOUNCE_MS)
    },
    [key, player, flush]
  )

  // Where to open: the newer of the local and the server copy (D22, D24).
  useLayoutEffect(() => {
    const best = chooseDraft(readLocalDraft(key), server)
    if (!best) return
    last.current = best.text
    player.setDraft(best)
    const all = sections(article.current)
    const n = parseReadPlace(best.text, all.length)
    // Restoring the saved place after hydration: localStorage is not
    // readable during the server render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (n !== null) setResumeAt(all[n])
    // Only on mount: later server props are this place coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Open at the section, its line above it, at once (D24).
  useLayoutEffect(() => {
    if (!resumeAt) return
    const line = article.current?.querySelector('[data-slot="read-resume"]')
    ;(line ?? resumeAt).scrollIntoView({ block: "start" })
    if (player.arrived()) resumeAt.focus({ preventScroll: true })
    // Only when the resume heading is found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeAt])

  useEffect(() => {
    const onScroll = () => {
      const n = reachedNow(article.current)
      record(n === null ? "" : String(n))
    }
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush()
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      window.removeEventListener("scroll", onScroll)
      document.removeEventListener("visibilitychange", onHidden)
      // Leaving Read another way (Previous) keeps the place (D23).
      if (!stopped.current) flush()
    }
  }, [article, record, flush])

  /** **Done reading**: nothing more is saved (D23). */
  const done = useCallback(() => {
    stopped.current = true
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    pending.current = null
    player.clearDraft(key)
  }, [key, player])

  const forget = useCallback(() => forgetLocalDraft(key), [key])

  /** **Read from the start** (D25): the title, scrolled to and focused. */
  const fromStart = useCallback(() => {
    window.scrollTo({ top: 0 })
    article.current
      ?.querySelector<HTMLElement>("h1")
      ?.focus({ preventScroll: true })
  }, [article])

  return { resumeAt, fromStart, done, forget }
}
