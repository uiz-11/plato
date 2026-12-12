"use client"

import {
  createContext,
  Fragment,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  currentPlace,
  exitSession,
  finishUnit,
  lookBack as readLookBack,
  recordEvent,
  saveDraft,
  undoSkip,
} from "@/app/actions/player"
import { samePosition, stepOf, type LessonStep } from "@/lib/engine/lesson"
import type {
  EventResult,
  ExpectedPosition,
  PlayerEnvelope,
  PlayerEvent,
  RecallAsk,
} from "@/lib/engine/player"

import type { LookBackScreen } from "./look-back-screens"
import {
  answeredAt,
  backLabel,
  chooseDraft,
  exclusiveRunner,
  firstScreenOf,
  screensBefore,
  type DraftCopy,
} from "./logic"
import { Outbox } from "./outbox"

// What every player screen shares (§8.4): the outbox, the active time, the
// drafts typed so far, and a polite live region (WF-J).

export type { DraftCopy }

interface PlayerRuntime {
  sessionId: string
  /** Active time so far, in ms: counted only while the tab is visible. */
  activeMs: () => number
  /**
   * Sends an event inside a unit, in the background. Returns its id.
   * `onSent` runs once the server has applied it.
   */
  send: (
    event: PlayerEvent,
    expected: ExpectedPosition,
    opts?: { id?: string; onSent?: () => void }
  ) => string
  /**
   * Sends a unit's last event once the outbox is empty; the next unit
   * arrives with the answer. Call inside a transition for a pending state.
   * Ignored while another finish or **×** is under way. Resolves true when
   * the server applied it. When the server asks the Recall question
   * instead, the tab takes its active time if larger and `onAsk` runs; that
   * is not a rejection (v1.3 D28, D31).
   */
  finish: (
    event: PlayerEvent,
    expected: ExpectedPosition,
    opts?: { id?: string; onAsk?: (ask: RecallAsk) => void }
  ) => Promise<boolean>
  /**
   * The position the unit is at now, as it moves locally: a unit reports it
   * with `report`, and ⋯ *Mark as skipped* sends it as its expected
   * position (§8.4).
   */
  report: (expected: ExpectedPosition) => void
  current: () => ExpectedPosition | null
  /**
   * The lesson step the unit has reached locally (Recall exercises move on
   * to step 5 inside one unit), for the steps row; undefined until a lesson
   * unit reports. `null` once the lesson is done.
   */
  lessonStep: { lessonId: string; step: LessonStep | null } | undefined
  /** Undo on the "Lesson N skipped" toast (§8.3), naming the skip's event. */
  undoSkip: (lessonId: string, skipEventId: string) => Promise<void>
  /**
   * **×**: saves drafts and the active time, then leaves or ends (§7.7).
   * An event set with `setExitEvent` is sent first, directly (v1.3 D32).
   */
  exit: () => Promise<void>
  /** What **×** sends before it exits, while the Recall question shows. */
  setExitEvent: (
    e: { event: PlayerEvent; expected: ExpectedPosition } | null
  ) => void
  /** The Recall question shows: no time-up line (v1.3 D33). */
  asking: boolean
  /** A finish or **×** is under way: the other waits (× is disabled). */
  busy: boolean
  /**
   * Bumped when the server rejects an event: the unit remounts from the
   * props, and again when the refreshed props arrive (`UnitBoundary`).
   */
  resync: number
  /** Typed text, mirrored here so × can save it (§8.4). */
  setDraft: (draft: DraftCopy) => void
  clearDraft: (key: string) => void
  announce: (text: string) => void
  /**
   * Whether this page has sent a unit's last event: a unit that mounts
   * after that arrived from the one before, not from a page load, so it
   * takes focus (WF-J).
   */
  arrived: () => boolean
  saving: boolean
  /**
   * The look-back (v1.3 D39): the screens it walks and the one it shows, or
   * null. Client state, not a position: it sends nothing and a reload lands
   * on the real place.
   */
  lookBack: { screens: LookBackScreen[]; index: number } | null
  /** Whether the live screen can open a look-back at all (Previous enabled). */
  canGoBack: boolean
  /** A look-back is waiting to open (v1.3 D39): **Previous** is busy. */
  openingLookBack: boolean
  /**
   * Opens the look-back at the last screen, at the first of a step, or at
   * the screen of an attempt (a row of the checkpoint result, v1.3 D55).
   */
  openLookBack: (
    target?: { lessonId: string; step: LessonStep } | { attemptId: string }
  ) => void
  /** The **Back to …** button's name: the unit's own words (D42). */
  backLabel: () => string
  /** A unit whose place is not in the position (the result) names it here. */
  setBackLabel: (label: string | null) => void
  lookBackTo: (index: number) => void
  /** Closes it; **Back to …** compares the place with the server's (D39). */
  closeLookBack: () => void
  /** Whether a look-back is open, readable at once from an event handler. */
  isLookingBack: () => boolean
}

const Ctx = createContext<PlayerRuntime | null>(null)

export function usePlayer(): PlayerRuntime {
  const ctx = use(Ctx)
  if (!ctx) throw new Error("usePlayer needs a PlayerRuntimeProvider")
  return ctx
}

export const newEventId = () => crypto.randomUUID()

/** Shown when the server refuses an event (§8.3); toasts are announced. */
export const REFUSED_TOAST = "Couldn't save that. Showing where you are."

/**
 * How long opening a look-back waits for the outbox to empty (v1.3 D39): about
 * the time the header takes to show "Saving…". Past it the opening is given up
 * once; the outbox keeps retrying, and nothing opens later by itself.
 */
export const LOOKBACK_WAIT_MS = 3000

/** Shown when a look-back cannot open (v1.3 D39); toasts are announced. */
export const LOOKBACK_TOAST =
  "Couldn't open that. Try again once you're back online."

/** Shown when the server could not read the list, with the network fine. */
export const LOOKBACK_ERROR_TOAST = "Couldn't open that. Try again."

/**
 * Shown when Undo on a skip no longer applies: the session moved on, or the
 * lesson changed elsewhere.
 */
export const UNDO_STALE_TOAST = "Couldn't undo the skip."

/** Next's own errors (the redirect to /unlock, not found) are never retried. */
function isNextError(error: unknown): boolean {
  try {
    unstable_rethrow(error)
    return false
  } catch {
    return true
  }
}

/**
 * Counts time while the tab is visible (§7.7). The server's `active_ms` wins
 * when it is ahead, for example after another tab's events.
 */
function useActiveTime(serverMs: number) {
  const base = useRef(serverMs)
  const since = useRef<number | null>(null)

  const read = useCallback(
    () =>
      base.current +
      (since.current === null ? 0 : performance.now() - since.current),
    []
  )

  /** Takes `ms` when it is ahead of the tab's own count. */
  const adopt = useCallback(
    (ms: number) => {
      if (ms > read()) {
        base.current = ms
        if (since.current !== null) since.current = performance.now()
      }
    },
    [read]
  )

  useEffect(() => adopt(serverMs), [serverMs, adopt])

  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === "visible") {
        since.current ??= performance.now()
      } else if (since.current !== null) {
        base.current += performance.now() - since.current
        since.current = null
      }
    }
    sync()
    document.addEventListener("visibilitychange", sync)
    return () => {
      document.removeEventListener("visibilitychange", sync)
      if (since.current !== null) {
        base.current += performance.now() - since.current
        since.current = null
      }
    }
  }, [])

  return { read, adopt }
}

export function PlayerRuntimeProvider({
  sessionId,
  activeMs: serverActiveMs,
  lookBackCount = 0,
  children,
}: {
  sessionId: string
  activeMs: number
  /** Finished items a look-back could open from the loaded screen (D41). */
  lookBackCount?: number
  children: React.ReactNode
}) {
  const router = useRouter()
  const { read: activeMs, adopt: adoptActiveMs } = useActiveTime(serverActiveMs)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const drafts = useRef(new Map<string, DraftCopy>())
  const position = useRef<ExpectedPosition | null>(null)
  const backOverride = useRef<string | null>(null)

  // Add to your answers is gone, so nothing reads its boards' local copies
  // any more; the server copies became notes (v1.4 D8).
  useEffect(() => forgetLocalNoteDrafts(), [])
  const [asking, setAsking] = useState(false)
  const exitEvent = useRef<{
    event: PlayerEvent
    expected: ExpectedPosition
  } | null>(null)
  const arrived = useRef(false)
  const [lessonStep, setLessonStep] =
    useState<PlayerRuntime["lessonStep"]>(undefined)
  const [busy, setBusy] = useState(false)
  const [lookBack, setLookBack] = useState<PlayerRuntime["lookBack"]>(null)
  const [sent, setSent] = useState(false)
  const looking = useRef(false)
  const opening = useRef(false)
  const [openingLookBack, setOpeningLookBack] = useState(false)
  const returnFocus = useRef<HTMLElement | null>(null)
  const [exclusive] = useState(() => exclusiveRunner(setBusy))
  const [resync, setResync] = useState(0)
  // The client's idea of the position was wrong: drop the unit's local
  // state and load the true one. A refusal also says so; a stale position
  // (another tab moved on) needs no explanation.
  const [rejected] = useState(
    () => (result: Extract<EventResult, { ok: false }>) => {
      if ("refused" in result) toast.error(REFUSED_TOAST)
      setResync((n) => n + 1)
      router.refresh()
    }
  )

  const [outbox] = useState(
    () =>
      new Outbox<PlayerEnvelope>({
        send: (env) => recordEvent(sessionId, env),
        onRejected: rejected,
        onSaving: setSaving,
        isFatal: isNextError,
      })
  )

  const envelope = useCallback(
    (event: PlayerEvent, expected: ExpectedPosition, id = newEventId()) => ({
      id,
      expected,
      activeMs: Math.round(activeMs()),
      event,
    }),
    [activeMs]
  )

  const runtime = useMemo<PlayerRuntime>(() => {
    return {
      sessionId,
      activeMs,
      saving,
      busy,
      resync,
      send(event, expected, opts) {
        const env = envelope(event, expected, opts?.id)
        outbox.push(env, opts?.onSent)
        // An answer alone leaves the item on screen, answered: it is not
        // earlier than the screen, so it opens nothing for Previous.
        if (event.kind !== "answer") setSent(true)
        return env.id
      },
      finish: async (event, expected, opts) => {
        let applied = false
        await exclusive(async () => {
          // An earlier event was rejected: the page is already reloading.
          if (!(await outbox.drainClean())) return
          // Before sending: the next unit can mount before this resolves.
          arrived.current = true
          const env = envelope(event, expected, opts?.id)
          const result = await outbox.sendNow(() => finishUnit(sessionId, env))
          if (result.ok) applied = true
          else if ("ask" in result && opts?.onAsk) {
            adoptActiveMs(result.ask.activeMs)
            opts.onAsk(result.ask)
          } else rejected(result)
        })
        return applied
      },
      report(expected) {
        position.current = expected
        const { session, lesson } = expected
        const next =
          session.unit === "lesson" && lesson
            ? { lessonId: session.lessonId, step: stepOf(lesson) }
            : undefined
        setLessonStep((was) =>
          was?.lessonId === next?.lessonId && was?.step === next?.step
            ? was
            : next
        )
      },
      current: () => position.current,
      lessonStep,
      undoSkip: (lessonId, skipEventId) =>
        exclusive(async () => {
          if (!(await outbox.drainClean())) return
          arrived.current = true
          const result = await outbox.sendNow(() =>
            undoSkip(sessionId, lessonId, skipEventId)
          )
          // Too late: nothing changed on the server, so the screen stays as
          // it is and only says so.
          if (!result.ok && "stale" in result) toast(UNDO_STALE_TOAST)
          else if (!result.ok) rejected(result)
        }).then(() => undefined),
      exit: () =>
        exclusive(async () => {
          const before = exitEvent.current
          if (before) {
            // Never queued, so a stop that cannot be sent leaves nothing to
            // re-send; whatever the answer, × still leaves (v1.3 D32).
            const env = envelope(before.event, before.expected)
            await outbox.sendNow(() => recordEvent(sessionId, env))
          }
          const copies = [...drafts.current.values()]
          const result = await outbox.sendNow(() =>
            exitSession(sessionId, Math.round(activeMs()), copies)
          )
          if (!result.ok) rejected(result)
        }).then(() => undefined),
      setExitEvent(e) {
        exitEvent.current = e
        setAsking(e !== null)
      },
      asking,
      setDraft(d) {
        drafts.current.set(d.key, d)
      },
      clearDraft(key) {
        drafts.current.delete(key)
      },
      arrived: () => arrived.current,
      announce(text) {
        // The same text twice in a row would not be announced again.
        setMessage((m) => (m === text ? `${text}\u00a0` : text))
      },
      lookBack,
      canGoBack: lookBackCount > 0 || sent,
      openingLookBack,
      isLookingBack: () => looking.current,
      backLabel: () => backOverride.current ?? backLabel(position.current),
      setBackLabel(label) {
        backOverride.current = label
      },
      openLookBack: async (target) => {
        // A second press while it opens, or while it is open, does nothing.
        if (opening.current || looking.current) return
        opening.current = true
        setOpeningLookBack(true)
        try {
          returnFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null
          let giveUp: ReturnType<typeof setTimeout> | undefined
          const drained = await Promise.race([
            outbox.drainClean(),
            new Promise<false>((resolve) => {
              giveUp = setTimeout(() => resolve(false), LOOKBACK_WAIT_MS)
            }),
          ]).finally(() => clearTimeout(giveUp))
          if (!drained) {
            toast(LOOKBACK_TOAST)
            return
          }
          const result = await readLookBack(sessionId).catch(() => null)
          if (!result) {
            // The request itself failed: the connection.
            toast(LOOKBACK_TOAST)
            return
          }
          if (!result.ok) {
            toast(LOOKBACK_ERROR_TOAST)
            return
          }
          const screens = screensBefore(
            result.screens,
            answeredAt(position.current)
          )
          const at = !target
            ? null
            : "attemptId" in target
              ? screens.findIndex((s) => s.attemptId === target.attemptId)
              : firstScreenOf(screens, target.lessonId, target.step)
          const index = at === null || at < 0 ? screens.length - 1 : at
          if (index < 0) return
          // Before the unit is hidden, so the blur that follows saves nothing.
          looking.current = true
          setLookBack({ screens, index })
        } finally {
          opening.current = false
          setOpeningLookBack(false)
        }
      },
      lookBackTo: (index) =>
        setLookBack((lb) =>
          lb
            ? {
                ...lb,
                index: Math.max(0, Math.min(index, lb.screens.length - 1)),
              }
            : lb
        ),
      closeLookBack: async () => {
        // At once: the learner is not kept waiting on the network.
        const mine = position.current
        looking.current = false
        setLookBack(null)
        requestAnimationFrame(() => returnFocus.current?.focus())
        // Another tab may have moved on: take the server's place if it differs.
        const place = await currentPlace(sessionId).catch(() => null)
        if (place?.ok && mine && !samePosition(place.expected, mine)) {
          setResync((n) => n + 1)
          router.refresh()
        }
      },
    }
  }, [
    lookBack,
    lookBackCount,
    openingLookBack,
    sent,
    sessionId,
    activeMs,
    saving,
    busy,
    resync,
    lessonStep,
    envelope,
    outbox,
    exclusive,
    rejected,
    router,
    adoptActiveMs,
    asking,
  ])

  return (
    <Ctx value={runtime}>
      {children}
      <div
        aria-live="polite"
        role="status"
        data-slot="player-announcer"
        className="sr-only"
      >
        {message}
      </div>
    </Ctx>
  )
}

/**
 * Wraps the current unit so it remounts, dropping its local state, whenever
 * the server rejects an event (§8.4). The page also keys the unit by its
 * position, so the refreshed props remount it again.
 */
export function UnitBoundary({ children }: { children: React.ReactNode }) {
  const { resync } = usePlayer()
  return <Fragment key={resync}>{children}</Fragment>
}

/**
 * Focus for a unit that arrived from the one before (WF-J): the button that
 * ended the last unit is gone, so focus falls back to the page. Then, and
 * when it is left in an overlay on its way out, it goes to the unit's first
 * heading, which each unit makes focusable (`tabIndex={-1}`). Render it after
 * the unit, keyed with it, so it runs after the unit's own effects.
 */
export function ArrivalFocus() {
  const player = usePlayer()
  useEffect(() => {
    if (!player.arrived()) return
    // Focus a learner put in the player stays: in the unit (which may have
    // moved it itself), the header, or a menu or dialog that is still open.
    // Anywhere else it is lost or about to be: the page, the closing ⋯ menu
    // that skipped the lesson, or a toast's Undo, which leaves with its toast.
    const main = document.querySelector<HTMLElement>(
      '[data-slot="player-main"]'
    )
    if (!main) return
    const active = document.activeElement
    if (
      active &&
      active !== document.body &&
      (main.contains(active) ||
        active.closest('[data-slot="player-header"]') ||
        active.closest(
          '[role="menu"]:not([data-closed]), [role="dialog"]:not([data-closed])'
        ))
    )
      return
    const heading = main.querySelector<HTMLElement>("h1, h2")
    if (process.env.NODE_ENV !== "production") {
      if (!heading) console.warn("ArrivalFocus: the unit has no h1 or h2")
      else if (!heading.hasAttribute("tabindex"))
        console.warn(
          "ArrivalFocus: the unit's first heading needs tabIndex={-1}",
          heading
        )
    }
    heading?.focus()
    // Only on mount: one unit, one arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

// --- Drafts -----------------------------------------------------------------

const storageKey = (key: string) => `plato:draft:${key}`

function readLocal(key: string): DraftCopy | null {
  try {
    const raw = localStorage.getItem(storageKey(key))
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<DraftCopy>
    return typeof v.text === "string" && typeof v.updatedAt === "number"
      ? { key, text: v.text, updatedAt: v.updatedAt }
      : null
  } catch {
    return null
  }
}

/** A draft's local copy, if it has one (§8.4). */
export const readLocalDraft = readLocal

/** Mirrors a draft to `localStorage`; the server copy still saves without it. */
export function writeLocalDraft(copy: DraftCopy): void {
  try {
    localStorage.setItem(
      storageKey(copy.key),
      JSON.stringify({ text: copy.text, updatedAt: copy.updatedAt })
    )
  } catch {
    // Storage full or disabled.
  }
}

/** The session a local copy was sent in by `submit()`, or null (v1.3 D60). */
function localSentIn(key: string): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(key)) ?? "null") as {
      sentIn?: unknown
    } | null
    return typeof v?.sentIn === "string" ? v.sentIn : null
  } catch {
    return null
  }
}

function markLocalSent(key: string, sessionId: string): void {
  const local = readLocal(key)
  if (!local) return
  try {
    localStorage.setItem(
      storageKey(key),
      JSON.stringify({
        text: local.text,
        updatedAt: local.updatedAt,
        sentIn: sessionId,
      })
    )
  } catch {
    // Storage full or disabled: the copy stays unmarked.
  }
}

/** Removes every local copy of an Add to your answers board (v1.4 D8). */
export function forgetLocalNoteDrafts(): void {
  try {
    const prefix = storageKey("note:")
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Storage disabled: nothing to clean up.
  }
}

/** Removes a draft's local copy once the server has its submitted text. */
export function forgetLocalDraft(key: string): void {
  try {
    localStorage.removeItem(storageKey(key))
  } catch {
    // Nothing to clean up.
  }
}

/**
 * Typed text (§8.4): every change is mirrored to `localStorage`, and reaches
 * the server on blur, in the event that submits it and in **×**. On load, a
 * local copy newer than the server's wins. `submit()` stops saving it as a
 * draft; `forget()` drops the local copy once the server has the text. An
 * empty `key` (the dev preview, v1.3 D59) keeps the text and saves nothing.
 * `submit()` also marks the local copy with the session that sent it: a
 * marked copy found in another session is stale, left by an event that was
 * applied while its reply never came back, and is dropped (v1.3 D60).
 */
export function useDraft(key: string, server: DraftCopy | null) {
  const player = usePlayer()
  const [text, setText] = useState(server?.text ?? "")
  const latest = useRef<DraftCopy | null>(server)

  useEffect(() => {
    if (!key) return
    let local = readLocal(key)
    const sentIn = localSentIn(key)
    if (local && sentIn !== null && sentIn !== player.sessionId) {
      forgetLocalDraft(key)
      local = null
    }
    const best = chooseDraft(local, server)
    if (best) {
      latest.current = best
      player.setDraft(best)
      // Restoring the local copy after hydration: localStorage is not
      // readable during the server render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setText(best.text)
    }
    // Only on mount: later server props are this text coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const change = useCallback(
    (value: string) => {
      setText(value)
      if (!key) return
      const copy = { key, text: value, updatedAt: Date.now() }
      latest.current = copy
      player.setDraft(copy)
      // If storage is full or disabled, the server copy still saves on blur.
      writeLocalDraft(copy)
    },
    [key, player]
  )

  const blur = useCallback(() => {
    const copy = latest.current
    if (!copy || copy === server) return
    // A look-back hides the unit and its field loses focus: no write (D48).
    if (player.isLookingBack()) return
    saveDraft(copy).catch(() => {
      // Kept locally and sent again with × or the submitting event.
    })
  }, [server, player])

  /**
   * The text was submitted: × no longer saves it as a draft. The local copy
   * is kept until `forget()`, once the server has the text, so a reload
   * before then still restores it.
   */
  // The copy `submit()` took, for `unsubmit()` when storage is unavailable.
  const submitted = useRef<DraftCopy | null>(null)

  const submit = useCallback(() => {
    submitted.current = latest.current
    latest.current = null
    if (!key) return
    player.clearDraft(key)
    markLocalSent(key, player.sessionId)
  }, [key, player])

  /** The event was not sent after all: the text is a draft again. */
  const unsubmit = useCallback(() => {
    if (!key) return
    const local = readLocal(key) ?? submitted.current
    if (!local) return
    latest.current = local
    player.setDraft(local)
    writeLocalDraft(local)
  }, [key, player])

  const forget = useCallback(() => {
    if (key) forgetLocalDraft(key)
  }, [key])

  return { text, change, blur, submit, unsubmit, forget }
}

/**
 * Reports the unit's current position to the runtime as it moves locally,
 * so ⋯ *Mark as skipped* can send it as its expected position (§8.4).
 */
/** Names **Back to …** while this unit is on screen (v1.3 D42, D55). */
export function useBackLabel(label: string): void {
  const { setBackLabel } = usePlayer()
  useLayoutEffect(() => {
    setBackLabel(label)
    return () => setBackLabel(null)
  }, [label, setBackLabel])
}

export function useReportPosition(expected: ExpectedPosition): void {
  const { report } = usePlayer()
  const key = JSON.stringify(expected)
  // Before paint, so the steps row never shows the step the unit left.
  useLayoutEffect(() => {
    report(JSON.parse(key) as ExpectedPosition)
  }, [key, report])
}
