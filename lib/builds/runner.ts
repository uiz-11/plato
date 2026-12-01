// The app's build runner (spec FR-008, FR-011, FR-013, FR-020; plan: Queue,
// checkpoints, and recovery). One in-process worker takes in-app builds in
// submission order and runs the shared builder on the build's own ChatGPT
// registration. It keeps running after the browser closes, and after a
// restart it recovers from the step store: committed steps replay and at
// most the interrupted step repeats.
//
// A paused build keeps its place and blocks the builds behind it. A build
// paused for lost access or ineligibility resumes by itself once its
// registration is usable again; every other pause waits for the learner.
// Temporary failures are retried with bounded backoff; one that lasts past
// the brief-outage window pauses the build (FR-013).

import { readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import { and, eq, inArray, sql } from "drizzle-orm"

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
} from "@/lib/builder/store"
import {
  ACTIVE_BUILD_STATES,
  CONTINUE_REQUIRED,
  type PauseReason,
} from "@/lib/builder/types"
import type { FetchedPage } from "@/lib/builder/web"
import { Workspace } from "@/lib/builder/workspace"
import { pauseReasonOf } from "@/lib/chatgpt/connection"
import { ProviderError } from "@/lib/chatgpt/errors"
import type { CatalogRoots } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import { build, buildStep, courseRequest } from "@/lib/db/schema"

import { DisplayCheckUnavailable } from "./display"
import {
  appPublisher,
  cancelBuild,
  committedEntry,
  completeCommittedPublications,
  discardUncommitted,
  plannedCourseId,
  takenCourseIds,
  type CancelResult,
  type PublisherDeps,
} from "./publication"
import { frontOfQueue } from "./queue"

/** Temporary failures that clear within this window are a brief outage (FR-013). */
export const BRIEF_OUTAGE_MS = 2 * 60 * 1000

/** Backoff between retries of a temporary failure. */
const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 30_000

/** How often an idle runner looks again without being poked. */
const IDLE_MS = 5000

/** What the runner needs of the ChatGPT connection. */
export interface RunnerConnection {
  /**
   * Throws `ConnectionUnavailable` unless the registration may be used for
   * inference now: it is active, accepted, grants plan usage and has no
   * usage limit waiting for Continue (FR-006, FR-011).
   */
  assertUsable(registrationId: string): void
}

export interface RunnerDeps {
  db: Db
  connection: RunnerConnection
  /** The model on a registration's plan, for one build. */
  model: (
    registrationId: string,
    opts: {
      webSearch: boolean
      build: { workspace: Workspace; requestId: string }
    }
  ) => BuilderModel
  roots: CatalogRoots
  /** Where each build's workspace lives, one folder per build. */
  workspaces: string
  /** Milliseconds since the epoch. */
  now: () => number
  displayCheck?: DisplayCheck | null
  /** Makes a build's publisher. Defaults to `appPublisher`. */
  publisher?: (deps: PublisherDeps) => Publisher
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<FetchedPage>
  /** Waits `ms`, or less if `signal` aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  outageMs?: number
  idleMs?: number
  log?: Pick<Console, "error">
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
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

export class BuildRunner {
  /** Not working the queue in the background (tests call `tick` directly). */
  private stopped = true
  /** `stop()` was called: work in progress ends without changing the build. */
  private halted = false
  private loop: Promise<void> | null = null
  private wake: (() => void) | null = null
  private poked = false
  private current: { buildId: string; controller: AbortController } | null =
    null
  /** Builds whose interrupted step the learner approved repeating (FR-013). */
  private readonly approvals = new Set<string>()
  /** Registrations whose account refused hosted web search. */
  private readonly noSearch = new Set<string>()
  private readonly sleep: NonNullable<RunnerDeps["sleep"]>
  private readonly outageMs: number
  private readonly idleMs: number
  private readonly log: Pick<Console, "error">

  constructor(private readonly deps: RunnerDeps) {
    this.sleep = deps.sleep ?? defaultSleep
    this.outageMs = deps.outageMs ?? BRIEF_OUTAGE_MS
    this.idleMs = deps.idleMs ?? IDLE_MS
    this.log = deps.log ?? console
  }

  /** Recovers, then runs the queue until `stop()`. Call after migrations. */
  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.halted = false
    try {
      this.recover()
    } catch (error) {
      // The queue still runs; what recovery could not finish waits for the
      // front of the queue to reach it.
      this.log.error("Build recovery failed:", error)
    }
    this.loop = this.work()
  }

  /**
   * Stops the worker. A build in progress stays *Building*, so the next
   * start recovers it like a restart would.
   */
  async stop(): Promise<void> {
    this.stopped = true
    this.halted = true
    this.current?.controller.abort()
    this.wake?.()
    await this.loop
    this.loop = null
  }

  get running(): boolean {
    return !this.stopped
  }

  /** Looks at the queue now: a build was queued, or the connection changed. */
  poke(): void {
    this.poked = true
    this.wake?.()
  }

  /** The learner chose Continue on an interrupted step (FR-013). */
  approveRepeat(buildId: string): void {
    this.approvals.add(buildId)
    this.poke()
  }

  /**
   * Cancels a build unless its publication has committed (FR-010), stops its
   * work if it is running, and discards its files.
   */
  async cancel(buildId: string): Promise<CancelResult> {
    const result = await cancelBuild(
      this.deps.db,
      buildId,
      this.deps.roots,
      this.deps.now(),
      this.planned
    )
    if (result.cancelled) {
      if (this.current?.buildId === buildId) this.current.controller.abort()
      else this.cleanUp(buildId)
    }
    this.poke()
    return result
  }

  // -------------------------------------------------------------------------
  // Recovery

  /**
   * After a restart (plan: In-app publication): a publication that committed
   * finishes its build as *Done*; one that did not leaves nothing visible.
   * Workspaces of builds that ended are removed. Steps recover when the build
   * runs again.
   */
  recover(): { completed: string[]; discarded: string[] } {
    const { db, roots } = this.deps
    const completed = completeCommittedPublications(
      db,
      roots,
      this.deps.now(),
      this.planned
    )
    const discarded = discardUncommitted(roots.built, this.publishing())
    const active = new Set(
      db
        .select({ id: build.id })
        .from(build)
        .where(
          and(
            eq(build.origin, "app"),
            inArray(build.state, [...ACTIVE_BUILD_STATES])
          )
        )
        .all()
        .map((r) => r.id)
    )
    for (const id of completed) this.removeWorkspace(id)
    let names: string[] = []
    try {
      names = readdirSync(this.deps.workspaces)
    } catch (error) {
      // No workspaces yet.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    for (const name of names)
      if (!active.has(name))
        try {
          this.removeWorkspace(name)
        } catch (error) {
          this.log.error(
            `Could not remove the workspace of build ${name}:`,
            error
          )
        }
    return { completed, discarded }
  }

  /** Course ids that active builds at Publish may still commit. */
  private publishing(): Set<string> {
    const ids = new Set<string>()
    for (const b of this.deps.db
      .select({ id: build.id })
      .from(build)
      .where(
        and(
          eq(build.origin, "app"),
          eq(build.stage, "publish"),
          inArray(build.state, [...ACTIVE_BUILD_STATES])
        )
      )
      .all()) {
      const id = plannedCourseId(this.workspaceDir(b.id))
      if (id) ids.add(id)
    }
    return ids
  }

  /** The course id a build's workspace plans to publish. */
  private readonly planned = (buildId: string) =>
    plannedCourseId(this.workspaceDir(buildId))

  private workspaceDir(buildId: string): string {
    return join(this.deps.workspaces, buildId)
  }

  private removeWorkspace(buildId: string): void {
    rmSync(this.workspaceDir(buildId), { recursive: true, force: true })
  }

  /** A build ended: its workspace goes, and a cancelled one's copy too. */
  private cleanUp(buildId: string): void {
    const { state } = loadBuild(this.deps.db, buildId)
    if (state === "building" || state === "queued" || state === "paused") return
    if (state === "cancelled")
      discardUncommitted(this.deps.roots.built, this.publishing())
    this.removeWorkspace(buildId)
  }

  // -------------------------------------------------------------------------
  // The queue

  private async work(): Promise<void> {
    while (!this.stopped) {
      this.poked = false
      let worked = false
      try {
        worked = await this.tick()
      } catch (error) {
        this.log.error("The build runner failed:", error)
      }
      if (!worked && !this.poked && !this.stopped) await this.idle()
    }
  }

  private idle(): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, this.idleMs)
      this.wake = done
      function done() {
        clearTimeout(timer)
        resolve()
      }
    }).finally(() => {
      this.wake = null
    })
  }

  /**
   * One decision on the front of the queue: start, pause, resume or run it.
   * Returns false when nothing can happen until something changes.
   */
  async tick(): Promise<boolean> {
    if (this.halted) return false
    const { db } = this.deps
    const front = frontOfQueue(db)
    if (!front) return false

    // Its course committed before the build could record it (recovery).
    if (front.stage === "publish") {
      const entry = committedEntry(
        this.deps.roots.built,
        front.requestId,
        this.planned(front.id)
      )
      if (entry) {
        this.apply(front.id, { type: "published", courseId: entry.id })
        this.cleanUp(front.id)
        return true
      }
    }

    const why = this.unusable(front.registrationId)
    switch (front.state) {
      case "paused": {
        // Only a cause that clears by itself resumes by itself (FR-011).
        if (CONTINUE_REQUIRED.has(front.pauseReason!)) return false
        if (why === null) return this.apply(front.id, { type: "resume" })
        // The cause changed, say from lost access to another account.
        if (why !== front.pauseReason)
          this.apply(front.id, { type: "pause", reason: why })
        return false
      }
      case "queued":
        // At the front without a usable connection: pause and say why (FR-008).
        if (why) return this.apply(front.id, { type: "pause", reason: why })
        return this.apply(front.id, { type: "start" })
      case "building":
        if (why) return this.apply(front.id, { type: "pause", reason: why })
        await this.runBuild(front.id)
        return true
      default:
        return false
    }
  }

  /** Why the registration cannot be used now, or null when it can. */
  private unusable(registrationId: string | null): PauseReason | null {
    if (!registrationId) return "access_lost"
    try {
      this.deps.connection.assertUsable(registrationId)
      return null
    } catch (error) {
      const reason = pauseReasonOf(error)
      if (reason) return reason
      throw error
    }
  }

  /** Applies an event; false if the build moved on meanwhile. */
  private apply(
    buildId: string,
    event: Parameters<typeof applyEvent>[2]
  ): boolean {
    try {
      applyEvent(this.deps.db, buildId, event, this.deps.now())
      return true
    } catch (error) {
      if (error instanceof TransitionError) return false
      throw error
    }
  }

  private committedSteps(buildId: string): number {
    return (
      this.deps.db
        .select({ n: sql<number>`count(*)` })
        .from(buildStep)
        .where(
          and(eq(buildStep.buildId, buildId), eq(buildStep.status, "committed"))
        )
        .get()?.n ?? 0
    )
  }

  /** Runs one *Building* build until it ends, pauses or is stopped. */
  private async runBuild(buildId: string): Promise<void> {
    const { db, now } = this.deps
    const row = db
      .select({
        registrationId: build.registrationId,
        requestId: build.requestId,
        text: courseRequest.text,
      })
      .from(build)
      .innerJoin(courseRequest, eq(courseRequest.id, build.requestId))
      .where(eq(build.id, buildId))
      .get()!
    const registrationId = row.registrationId!
    let controller = new AbortController()
    this.current = { buildId, controller }
    const store = new StepStore(db, buildId, {
      now,
      approveRepeat: this.approvals.delete(buildId),
    })
    const workspace = new Workspace(this.workspaceDir(buildId))
    const publish = (this.deps.publisher ?? appPublisher)({
      db,
      buildId,
      roots: this.deps.roots,
      now,
    })

    let outageSince: number | null = null
    let delay = FIRST_RETRY_MS
    let committed = this.committedSteps(buildId)
    try {
      for (;;) {
        try {
          await runBuilder({
            db,
            buildId,
            request: { id: row.requestId, text: row.text },
            model: this.deps.model(registrationId, {
              webSearch: !this.noSearch.has(registrationId),
              build: { workspace, requestId: row.requestId },
            }),
            workspace,
            now,
            publish,
            takenIds: () => takenCourseIds(this.deps.roots),
            displayCheck: this.deps.displayCheck ?? null,
            fetchPage: this.deps.fetchPage,
            signal: controller.signal,
            store,
          })
          return
        } catch (error) {
          // Cancelled or paused elsewhere, or the runner is stopping: a
          // stopped build stays *Building* and recovers on the next start.
          if (this.halted) return
          if (loadBuild(db, buildId).state !== "building") return

          if (error instanceof StepNeedsApproval) {
            this.apply(buildId, { type: "pause", reason: "interrupted" })
            return
          }
          // A switch or disconnect stops the request (FR-004); the
          // connection then says why the build cannot go on.
          const reason =
            pauseReasonOf(error) ??
            (isAbort(error, controller.signal)
              ? this.unusable(registrationId)
              : null)
          if (reason) {
            this.apply(buildId, { type: "pause", reason })
            return
          }
          if (isAbort(error, controller.signal)) {
            // Stopped for no lasting reason: carry on.
            controller = new AbortController()
            this.current = { buildId, controller }
            continue
          }
          if (refusedSearch(error) && !this.noSearch.has(registrationId)) {
            this.noSearch.add(registrationId)
            store.noteRetry(
              "Retrying without web search, which this account does not offer"
            )
            continue
          }
          if (isTemporary(error)) {
            // A committed step since the last failure ends that outage.
            const nowCommitted = this.committedSteps(buildId)
            if (nowCommitted !== committed) {
              committed = nowCommitted
              outageSince = null
              delay = FIRST_RETRY_MS
            }
            outageSince ??= now()
            if (now() - outageSince >= this.outageMs) {
              appendActivity(
                db,
                buildId,
                now(),
                "problem",
                "ChatGPT has been unavailable for more than 2 minutes"
              )
              this.apply(buildId, { type: "pause", reason: "interrupted" })
              return
            }
            store.noteRetry(
              "Retrying after a temporary problem reaching ChatGPT"
            )
            await this.sleep(delay, controller.signal)
            delay = Math.min(delay * 2, MAX_RETRY_MS)
            continue
          }
          // A defect or a refusal no retry fixes: wait for the learner.
          this.log.error(`Build ${buildId} stopped:`, error)
          appendActivity(
            db,
            buildId,
            now(),
            "problem",
            error instanceof DisplayCheckUnavailable
              ? "The display check could not start its browser"
              : "The build stopped on an unexpected problem"
          )
          this.apply(buildId, { type: "pause", reason: "interrupted" })
          return
        }
      }
    } finally {
      this.current = null
      this.cleanUp(buildId)
    }
  }
}
