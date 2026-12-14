// Runs one *Building* build until it ends, pauses or is stopped (spec FR-011,
// FR-013, FR-021): the recovery rules every runner of the builder shares.
// Committed steps replay and at most the interrupted step repeats.
// Temporary failures are retried with bounded backoff; one that lasts past
// the brief-outage window pauses the build, as does anything that needs the
// learner to continue.

import { and, eq, sql } from "drizzle-orm"

import { runBuilder } from "@/lib/builder/builder"
import { TransitionError } from "@/lib/builder/machine"
import type { BuilderModel } from "@/lib/builder/model"
import type { DisplayCheck, Publisher } from "@/lib/builder/stages"
import {
  appendActivity,
  applyEvent,
  loadBuild,
  StepNeedsApproval,
  StepStore,
  type DoneHook,
} from "@/lib/builder/store"
import type { PauseReason } from "@/lib/builder/types"
import type { FetchedPage } from "@/lib/builder/web"
import type { Workspace } from "@/lib/builder/workspace"
import { pauseReasonOf } from "@/lib/chatgpt/connection"
import { ProviderError } from "@/lib/chatgpt/errors"
import type { Db } from "@/lib/db/client"
import { buildStep } from "@/lib/db/schema"

import { DisplayCheckUnavailable } from "./display"

/** Temporary failures that clear within this window are a brief outage (FR-013). */
export const BRIEF_OUTAGE_MS = 2 * 60 * 1000

/** Backoff between retries of a temporary failure. */
const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 30_000

export interface DriveDeps {
  db: Db
  buildId: string
  request: { id: string; text: string }
  /** The model for this build; `webSearch` is false once the account refused it. */
  model: (opts: { webSearch: boolean }) => BuilderModel
  workspace: Workspace
  /** Milliseconds since the epoch. */
  now: () => number
  publish: Publisher
  /** Copies the course and its store in, for a lesson or checkpoint build (v1.2 D32). */
  seed?: (workspace: Workspace) => void
  /** Runs in the transaction that ends the build *Done* (v1.2 D39, D44). */
  onDone?: DoneHook
  takenIds: () => ReadonlySet<string>
  displayCheck?: DisplayCheck | null
  /** Write corrections (v1.5 D18); on unless a test says false (D38). */
  corrections?: boolean
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<FetchedPage>
  /** The learner approved repeating an interrupted step (FR-013). */
  approveRepeat?: boolean
  /**
   * Called when the build stops paused with that approval still unused, such
   * as by a learner's pause before the repeat, so it is not asked again.
   */
  keepApproval?: () => void
  /** Why the build's account cannot be used now, or null when it can. */
  unusable: () => PauseReason | null
  /** The caller is stopping: the build stays *Building* and recovers later. */
  halted: () => boolean
  /** Gets each abort controller in turn, so the caller can stop the request. */
  onController?: (controller: AbortController) => void
  /**
   * Gets the controller of each wait before a retry, so a pause can wake it
   * without aborting the call's (v1.4 D31).
   */
  onRetryWait?: (controller: AbortController) => void
  /** Whether the account refused hosted web search, kept across builds. */
  noSearch?: { has(): boolean; add(): void }
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  outageMs?: number
  log?: Pick<Console, "error">
}

export function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done, { once: true })
    function done() {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
  })
}

function isAbort(e: unknown, signal: AbortSignal): boolean {
  if (e instanceof ProviderError) return e.kind === "aborted"
  return signal.aborted || (e instanceof Error && e.name === "AbortError")
}

/** Failures that may clear by themselves: retried within the outage window. */
function isTemporary(e: unknown): boolean {
  return e instanceof ProviderError && (e.retryable || e.kind === "failed")
}

/** The account refused hosted web search (research: Web search). */
function refusedSearch(e: unknown): boolean {
  return (
    e instanceof ProviderError &&
    e.kind === "unsupported" &&
    /web_search/.test(e.diagnostics.param ?? e.diagnostics.message ?? "")
  )
}

function committedSteps(db: Db, buildId: string): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(buildStep)
      .where(
        and(eq(buildStep.buildId, buildId), eq(buildStep.status, "committed"))
      )
      .get()?.n ?? 0
  )
}

/** Applies an event; false if the build moved on meanwhile. */
export function applyIfAllowed(
  db: Db,
  buildId: string,
  event: Parameters<typeof applyEvent>[2],
  at: number,
  onDone?: DoneHook
): boolean {
  try {
    applyEvent(db, buildId, event, at, onDone)
    return true
  } catch (error) {
    if (error instanceof TransitionError) return false
    throw error
  }
}

/** Runs the build until it ends, pauses, or the caller halts. */
export async function driveBuild(deps: DriveDeps): Promise<void> {
  const { db, buildId, now } = deps
  const log = deps.log ?? console
  const outageMs = deps.outageMs ?? BRIEF_OUTAGE_MS
  let searchRefused = false
  const noSearch = deps.noSearch ?? {
    has: () => searchRefused,
    add: () => void (searchRefused = true),
  }
  const pause = (reason: PauseReason) =>
    applyIfAllowed(db, buildId, { type: "pause", reason }, now())
  /** A retry is new work: a learner's pause lands first (v1.4 D31). */
  const pausedOnRequest = () =>
    loadBuild(db, buildId).pauseRequestedAt !== null && pause("learner")

  let controller = new AbortController()
  deps.onController?.(controller)
  const store = new StepStore(db, buildId, {
    now,
    approveRepeat: deps.approveRepeat,
  })
  let outageSince: number | null = null
  let delay = FIRST_RETRY_MS
  let committed = committedSteps(db, buildId)
  try {
    for (;;) {
      try {
        await runBuilder({
          db,
          buildId,
          request: deps.request,
          model: deps.model({ webSearch: !noSearch.has() }),
          workspace: deps.workspace,
          now,
          publish: deps.publish,
          seed: deps.seed,
          onDone: deps.onDone,
          takenIds: deps.takenIds,
          displayCheck: deps.displayCheck ?? null,
          corrections: deps.corrections ?? true,
          fetchPage: deps.fetchPage,
          signal: controller.signal,
          store,
        })
        return
      } catch (error) {
        // Cancelled or paused elsewhere, or the caller is stopping: a stopped
        // build stays *Building* and recovers on the next run.
        if (deps.halted()) return
        if (loadBuild(db, buildId).state !== "building") return

        if (error instanceof StepNeedsApproval) {
          pause("interrupted")
          return
        }
        // A switch or disconnect stops the request (FR-004); the connection
        // then says why the build cannot go on.
        const reason =
          pauseReasonOf(error) ??
          (isAbort(error, controller.signal) ? deps.unusable() : null)
        if (reason) {
          pause(reason)
          return
        }
        if (isAbort(error, controller.signal)) {
          // Stopped for no lasting reason: carry on.
          controller = new AbortController()
          deps.onController?.(controller)
          continue
        }
        if (refusedSearch(error) && !noSearch.has()) {
          noSearch.add()
          if (pausedOnRequest()) return
          store.noteRetry(
            "Retrying without web search, which this account does not offer"
          )
          continue
        }
        if (isTemporary(error)) {
          // A pause the learner asked for wins over the outage window (D31).
          if (pausedOnRequest()) return
          // A committed step since the last failure ends that outage.
          const nowCommitted = committedSteps(db, buildId)
          if (nowCommitted !== committed) {
            committed = nowCommitted
            outageSince = null
            delay = FIRST_RETRY_MS
          }
          outageSince ??= now()
          if (now() - outageSince >= outageMs) {
            appendActivity(
              db,
              buildId,
              now(),
              "problem",
              "ChatGPT has been unavailable for more than 2 minutes"
            )
            pause("interrupted")
            return
          }
          store.noteRetry("Retrying after a temporary problem reaching ChatGPT")
          // Its own signal, so a pause wakes the wait and aborts no call (D31).
          const wait = new AbortController()
          deps.onRetryWait?.(wait)
          await deps.sleep(
            delay,
            AbortSignal.any([controller.signal, wait.signal])
          )
          delay = Math.min(delay * 2, MAX_RETRY_MS)
          continue
        }
        // A defect or a refusal no retry fixes: wait for a person.
        log.error(`Build ${buildId} stopped:`, error)
        appendActivity(
          db,
          buildId,
          now(),
          "problem",
          error instanceof DisplayCheckUnavailable
            ? "The display check could not start its browser"
            : "The build stopped on an unexpected problem"
        )
        pause("interrupted")
        return
      }
    }
  } finally {
    if (store.approvalUnused && loadBuild(db, buildId).state === "paused")
      deps.keepApproval?.()
  }
}
