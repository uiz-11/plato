// The app's build runner (spec FR-008, FR-011, FR-013, FR-020; plan: Queue,
// checkpoints, and recovery). One in-process worker takes in-app builds in
// submission order and runs the shared builder on the build's own ChatGPT
// registration. It keeps running after the browser closes, and after a
// restart it recovers from the step store: committed steps replay and at
// most the interrupted step repeats.
//
// A build Plato paused keeps its place and blocks the builds behind it; one
// the learner paused leaves the queue (v1.4 D33). A build paused for lost
// access or ineligibility resumes by itself once its registration is usable
// again; every other pause waits for the learner.
// Temporary failures are retried with bounded backoff; one that lasts past
// the brief-outage window pauses the build (FR-013).

import { chmodSync, cpSync, existsSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import { and, eq, inArray } from "drizzle-orm"

import type { BuilderModel } from "@/lib/builder/model"
import {
  RESUMABLE,
  type DisplayCheck,
  type Publisher,
} from "@/lib/builder/stages"
import { loadBuild } from "@/lib/builder/store"
import {
  ACTIVE_BUILD_STATES,
  BUILD_STAGES,
  CONTINUE_REQUIRED,
  isPartKind,
  type BuildStage,
  type PauseReason,
} from "@/lib/builder/types"
import type { FetchedPage } from "@/lib/builder/web"
import { Workspace } from "@/lib/builder/workspace"
import { pauseReasonOf } from "@/lib/chatgpt/connection"
import type { CatalogRoots } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import { build, courseRequest } from "@/lib/db/schema"

import {
  applyIfAllowed,
  BRIEF_OUTAGE_MS,
  defaultSleep,
  driveBuild,
} from "./drive"
import {
  appPublisher,
  cancelBuild,
  replaceBuild,
  committedCourse,
  completeCommittedPublications,
  discardOrphanStores,
  discardUncommitted,
  discardUnlistedParts,
  finishUnpublishedPart,
  finishUnpublishedPartNow,
  plannedCourseId,
  takenCourseIds,
  type CancelResult,
  type PublisherDeps,
  withPublicationLock,
} from "./publication"
import { followPublication } from "./follow"
import { frontOfQueue } from "./queue"
import { stagedUpgrade } from "./upgrade"
import { seedPart } from "./sources"
import { keepsStartOverFiles } from "./requests"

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
  /** The per-course source stores (`course-sources/`, v1.2 D31). */
  sources: string
  /** Milliseconds since the epoch. */
  now: () => number
  displayCheck?: DisplayCheck | null
  /**
   * Builds write corrections (v1.5 D18). Left out on `main` until a
   * correction shows in the app (T004, D38); on unless a test says false.
   */
  corrections?: boolean
  /** Makes a build's publisher. Defaults to `appPublisher`. */
  publisher?: (deps: PublisherDeps) => Publisher
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<FetchedPage>
  /** Waits `ms`, or less if `signal` aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  outageMs?: number
  idleMs?: number
  /**
   * The always-on service's Plato folder (`PLATO_SERVICE=1`): a staged
   * upgrade is applied between builds by exiting with status 0 (D12).
   */
  upgrade?: {
    folder: string
    exit: (code: number) => void
    /** A daily backup is running: an upgrade waits for it (D30). */
    backupRunning?: () => boolean
  }
  log?: Pick<Console, "error">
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
  /** The run of the build now *Building*, until its clean-up has ended. */
  private run: { buildId: string; done: Promise<void> } | null = null
  /** The wait before a retry of the running build, if it is waiting (D31). */
  private retryWait: { buildId: string; controller: AbortController } | null =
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
   * Ends the wait before a retry of `buildId`, if it is waiting, without
   * aborting any call: the retry then meets the pause check (v1.4 D31).
   */
  wakeRetry(buildId: string): void {
    if (this.retryWait?.buildId === buildId) this.retryWait.controller.abort()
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
      else await this.cleanUp(buildId)
    }
    this.poke()
    return result
  }

  /**
   * Copies a failed or paused build's workspace for its start-over or rebuild
   * (FR-010, v1.4 FR-006), clearing the files of `stage` and every later stage
   * so it starts clean, and their gates. False if the stage cannot resume or
   * the failed build's files are gone or could not be copied.
   */
  carryWorkspace(fromId: string, toId: string, stage: BuildStage): boolean {
    const outputs = RESUMABLE[stage]
    const from = this.workspaceDir(fromId)
    if (!outputs || !existsSync(from)) return false
    const to = this.workspaceDir(toId)
    try {
      cpSync(from, to, { recursive: true, verbatimSymlinks: true })
      chmodSync(to, 0o700)
      const later = BUILD_STAGES.slice(BUILD_STAGES.indexOf(stage))
      // The chosen stage's outputs and every later stage's: a rebuild from
      // Scope also drops what Research left (v1.4 D27).
      for (const s of later)
        for (const path of RESUMABLE[s] ?? [])
          rmSync(join(to, path), { recursive: true, force: true })
      const gates = join(to, "gates")
      for (const name of existsSync(gates) ? readdirSync(gates) : [])
        if (later.some((s) => name.startsWith(`${s}-`)))
          rmSync(join(gates, name), { force: true })
    } catch (error) {
      // Starting over from Key questions still works without the files.
      this.log.error(`Could not keep the work of build ${fromId}:`, error)
      this.removeWorkspace(toId)
      return false
    }
    return true
  }

  /**
   * `cancel`, then waits until the build's run, if it is running, has ended
   * and cleaned up (v1.4 FR-009): nothing of it writes afterwards. A run
   * that settles late, say a call that ignores the abort, is waited for. A
   * build whose publication committed is waited for as it ends *Done*.
   */
  async cancelAndSettle(buildId: string): Promise<CancelResult> {
    const result = await this.cancel(buildId)
    const run = this.run
    if (run?.buildId === buildId) await run.done.catch(() => {})
    return result
  }

  /**
   * Ends a paused build and runs `create` in the same transaction, so the new
   * build takes its place as the request's one active build (v1.4 FR-006).
   * Nothing changes if `create` throws; `{ cancelled: false }` if the build is
   * not paused or its publication has committed.
   */
  async replace(buildId: string, create: () => void): Promise<CancelResult> {
    const result = await replaceBuild(
      this.deps.db,
      buildId,
      this.deps.roots,
      this.deps.now(),
      this.planned,
      create
    )
    if (result.cancelled) await this.cleanUp(buildId)
    this.poke()
    return result
  }

  /**
   * Runs `write` under the publication lock, as `cancel` and `replace` are,
   * so no course publishes while it reads the catalog and writes; then
   * cleans up the build it ended, if any (v1.5 FR-006). `write` must be
   * synchronous and do its writes in one transaction.
   */
  async exclusive<T>(
    write: () => { result: T; ended: string | null }
  ): Promise<T> {
    const { result, ended } = await withPublicationLock(
      this.deps.roots.built,
      write
    )
    if (ended) await this.cleanUp(ended)
    return result
  }

  /** Removes a workspace that `carryWorkspace` made for a build never queued. */
  dropWorkspace(buildId: string): void {
    this.removeWorkspace(buildId)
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
      this.planned,
      this.onDone
    )
    const discarded = discardUncommitted(roots.built, this.publishing())
    discardUnlistedParts(roots.built, this.deps.sources, this.publishingParts())
    discardOrphanStores(roots.built, this.deps.sources, this.publishing())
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
      if (!active.has(name) && !this.keepsForStartOver(name))
        try {
          // A part build that ended unpublished leaves its reports first (D43).
          const part = this.endedPart(name)
          if (part)
            finishUnpublishedPartNow(
              roots.built,
              this.workspaceDir(name),
              part.courseId,
              part.part
            )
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

  /** `<course>/<kind>-<id>` of active part builds at Publish (v1.2 D41). */
  private publishingParts(): Set<string> {
    return new Set(
      this.deps.db
        .select({
          kind: build.targetKind,
          id: build.targetId,
          courseId: build.courseId,
        })
        .from(build)
        .where(
          and(
            eq(build.origin, "app"),
            eq(build.stage, "publish"),
            inArray(build.state, [...ACTIVE_BUILD_STATES]),
            inArray(build.targetKind, ["lesson", "checkpoint"])
          )
        )
        .all()
        .map((r) => `${r.courseId}/${r.kind}-${r.id}`)
    )
  }

  /** A lesson or checkpoint build that ended without publishing, if it is one. */
  private endedPart(buildId: string): {
    courseId: string
    part: { kind: "lesson" | "checkpoint"; id: string }
  } | null {
    const row = this.deps.db
      .select({
        state: build.state,
        kind: build.targetKind,
        id: build.targetId,
        courseId: build.courseId,
      })
      .from(build)
      .where(eq(build.id, buildId))
      .get()
    if (
      !row ||
      !isPartKind(row.kind) ||
      !row.id ||
      !row.courseId ||
      !["not_built", "cancelled"].includes(row.state)
    )
      return null
    return { courseId: row.courseId, part: { kind: row.kind, id: row.id } }
  }

  /** What follows a publication, in its build's last transaction (D39, D44). */
  private readonly onDone = followPublication({
    builtRoot: this.deps.roots.built,
    canBuild: (registrationId) => this.unusable(registrationId) === null,
  })

  /** The course id a build's workspace plans to publish. */
  private readonly planned = (buildId: string) =>
    plannedCourseId(this.workspaceDir(buildId))

  private workspaceDir(buildId: string): string {
    return join(this.deps.workspaces, buildId)
  }

  private removeWorkspace(buildId: string): void {
    rmSync(this.workspaceDir(buildId), { recursive: true, force: true })
  }

  /**
   * A *Not built* build keeps its workspace while it offers start-over, so
   * the start-over can keep the stages it passed (FR-010).
   */
  private keepsForStartOver(buildId: string): boolean {
    return keepsStartOverFiles(this.deps.db, buildId)
  }

  /**
   * A build ended: its workspace goes, unless it may still start over, and a
   * cancelled one's copy too. A start-over that did not end cancelled
   * supersedes its failed build, whose kept workspace goes with it.
   */
  private async cleanUp(buildId: string): Promise<void> {
    const { state } = loadBuild(this.deps.db, buildId)
    if (state === "building" || state === "queued" || state === "paused") return
    const part = this.endedPart(buildId)
    if (part)
      await finishUnpublishedPart(
        this.deps.roots.built,
        this.workspaceDir(buildId),
        part.courseId,
        part.part
      )
    else if (state === "cancelled")
      discardUncommitted(this.deps.roots.built, this.publishing())
    const of = this.deps.db
      .select({ startOverOf: build.startOverOf })
      .from(build)
      .where(eq(build.id, buildId))
      .get()?.startOverOf
    if (of && state !== "cancelled") this.removeWorkspace(of)
    if (!this.keepsForStartOver(buildId)) this.removeWorkspace(buildId)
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
    const upgrade = this.deps.upgrade
    const staged = upgrade
      ? stagedUpgrade(db, upgrade.folder, upgrade.backupRunning)
      : "none"
    if (staged === "hold") return false
    if (staged === "exit") {
      this.halted = true
      upgrade!.exit(0)
      return false
    }
    const front = frontOfQueue(db)
    if (!front) return false

    // Its course committed before the build could record it (recovery).
    if (front.stage === "publish") {
      const courseId = committedCourse(
        this.deps.roots.built,
        front,
        this.planned
      )
      if (courseId) {
        applyIfAllowed(
          this.deps.db,
          front.id,
          { type: "published", courseId },
          this.deps.now(),
          this.onDone
        )
        await this.cleanUp(front.id)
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
        // A pause requested before a restart lands before the build runs (D31).
        if (front.pauseRequestedAt !== null)
          return this.apply(front.id, { type: "pause", reason: "learner" })
        if (why) return this.apply(front.id, { type: "pause", reason: why })
        {
          const run = { buildId: front.id, done: this.runBuild(front.id) }
          this.run = run
          try {
            await run.done
          } finally {
            if (this.run === run) this.run = null
          }
        }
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
    event: Parameters<typeof applyIfAllowed>[2]
  ): boolean {
    return applyIfAllowed(this.deps.db, buildId, event, this.deps.now())
  }

  /** Runs one *Building* build until it ends, pauses or is stopped. */
  private async runBuild(buildId: string): Promise<void> {
    const { db, now } = this.deps
    const row = db
      .select({
        registrationId: build.registrationId,
        requestId: build.requestId,
        targetKind: build.targetKind,
        courseId: build.courseId,
        text: courseRequest.text,
      })
      .from(build)
      .innerJoin(courseRequest, eq(courseRequest.id, build.requestId))
      .where(eq(build.id, buildId))
      .get()!
    const registrationId = row.registrationId!
    const workspace = new Workspace(this.workspaceDir(buildId))
    try {
      await driveBuild({
        db,
        buildId,
        request: { id: row.requestId, text: row.text },
        model: ({ webSearch }) =>
          this.deps.model(registrationId, {
            webSearch,
            build: { workspace, requestId: row.requestId },
          }),
        workspace,
        now,
        onDone: this.onDone,
        publish: (this.deps.publisher ?? appPublisher)({
          db,
          buildId,
          roots: this.deps.roots,
          sources: this.deps.sources,
          now,
        }),
        ...(isPartKind(row.targetKind) && row.courseId
          ? {
              seed: seedPart(
                this.deps.sources,
                this.deps.roots.built,
                row.courseId
              ),
            }
          : {}),
        takenIds: () => takenCourseIds(this.deps.roots),
        displayCheck: this.deps.displayCheck ?? null,
        corrections: this.deps.corrections ?? true,
        fetchPage: this.deps.fetchPage,
        approveRepeat: this.approvals.delete(buildId),
        keepApproval: () => void this.approvals.add(buildId),
        unusable: () => this.unusable(registrationId),
        halted: () => this.halted,
        onController: (controller) => {
          this.current = { buildId, controller }
        },
        onRetryWait: (controller) => {
          this.retryWait = { buildId, controller }
        },
        noSearch: {
          has: () => this.noSearch.has(registrationId),
          add: () => void this.noSearch.add(registrationId),
        },
        sleep: this.sleep,
        outageMs: this.outageMs,
        log: this.log,
      })
    } finally {
      this.current = null
      this.retryWait = null
      await this.cleanUp(buildId)
    }
  }
}
