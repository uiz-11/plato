// The learner's build actions (spec FR-006–FR-011, FR-022; tasks T008):
// submitting a request, building a saved one, and continuing, cancelling or
// starting over a build. Framework-free, so the server actions stay thin and
// the rules are tested against a real database and runner.
//
// Every in-app build starts with one of these learner actions (FR-006). A
// request is always saved first, so a connection problem never loses the
// learner's words (FR-007, FR-012).

import { randomUUID } from "node:crypto"

import { and, asc, desc, eq, gt, inArray, ne, notInArray } from "drizzle-orm"

import {
  applyEvent,
  loadBuild,
  nextQueueOrder,
  type CarriedStages,
} from "@/lib/builder/store"
import {
  ACTIVE_BUILD_STATES,
  BUILD_STAGES,
  COURSE_KINDS,
  isPartKind,
  MAX_GATE_ATTEMPTS,
  type BuildStage,
  type BuildState,
  type PauseReason,
} from "@/lib/builder/types"
import { TransitionError } from "@/lib/builder/machine"
import type { ConnectionState } from "@/lib/chatgpt/state"
import type { LoadedCourse } from "@/lib/content/load"
import type { NotBuiltEntry, PublishedEntry } from "@/lib/content/schema"
import type { Db } from "@/lib/db/client"
import { build, buildStage, buildStep, courseRequest } from "@/lib/db/schema"
import { requestStatus } from "@/lib/engine/status"

import { queuePartByHand, queueRetry } from "./follow"
import type { CancelResult } from "./publication"
import {
  BuildAlreadyActive,
  enqueueBuild,
  RequestReserved,
  RUNNABLE_KINDS,
} from "./queue"

/** What the actions need of the ChatGPT connection. */
export interface ActionConnection {
  status(): {
    state: ConnectionState
    active: { id: string; usageLimited: boolean } | null
  }
  /** The learner chose Continue after a usage limit (FR-011). */
  clearUsageLimit(registrationId: string): void
}

/** What the actions need of the build runner. */
export interface ActionRunner {
  /** A build was queued or continued: look at the queue now. */
  poke(): void
  /** The learner approved repeating an interrupted step (FR-013). */
  approveRepeat(buildId: string): void
  /** A pause was requested: end the build's wait before a retry (v1.4 D31). */
  wakeRetry(buildId: string): void
  cancel(buildId: string): Promise<CancelResult>
  /**
   * Ends a paused build and runs `create` with it in one transaction (v1.4
   * FR-006); nothing changes if `create` throws.
   */
  replace(buildId: string, create: () => void): Promise<CancelResult>
  /**
   * Copies a failed build's workspace for a start-over at `stage`; false if
   * it cannot (FR-010). `dropWorkspace` undoes it if the build is not queued.
   */
  carryWorkspace(fromId: string, toId: string, stage: BuildStage): boolean
  dropWorkspace(buildId: string): void
}

export interface ActionDeps {
  db: Db
  connection: ActionConnection
  runner: ActionRunner
  /** Both catalog roots' outcomes, for the request's status (FR-009). */
  catalog: () => {
    published: readonly Pick<PublishedEntry, "requestId">[]
    notBuilt: readonly Pick<
      NotBuiltEntry,
      "requestId" | "reason" | "decidedAt"
    >[]
  }
  /** Milliseconds since the epoch. */
  now: () => number
  /** A published course by id, for lesson and checkpoint builds (v1.2 D44). */
  course?: (courseId: string) => LoadedCourse | null
}

/** Why a build could not start. */
export type StartRefusal =
  /** The connection is not *Connected*: fix it in Settings (WF-B2). */
  | { ok: false; reason: "connection"; state: ConnectionState }
  /** The operator holds the request (FR-022). */
  | { ok: false; reason: "reserved" }
  /** The request already has a queued, running or paused build (FR-008). */
  | { ok: false; reason: "active"; buildId: string | null }
  /** Published, not this action's to build, or unknown. */
  | { ok: false; reason: "unavailable" }

export type StartResult =
  | {
      ok: true
      buildId: string
      /**
       * The active registration has an observed usage limit: the build is
       * queued and pauses for it at the front (Edge Cases, FR-012).
       */
      usageLimited: boolean
    }
  | StartRefusal

/** The active registration, when the connection may start a build. */
function usable(
  deps: ActionDeps
):
  | { ok: true; id: string; usageLimited: boolean }
  | { ok: false; state: ConnectionState } {
  const { state, active } = deps.connection.status()
  if (state !== "connected" || !active) return { ok: false, state }
  return { ok: true, id: active.id, usageLimited: active.usageLimited }
}

function enqueue(
  deps: ActionDeps,
  requestId: string,
  registration: { id: string; usageLimited: boolean },
  startOverOf: string | null = null,
  // New requests build their outline first (v1.2 D38).
  targetKind: "course" | "outline" = "outline"
): StartResult {
  const buildId = randomUUID()
  const carry = startOverOf ? carriedStages(deps, startOverOf, buildId) : null
  try {
    enqueueBuild(
      deps.db,
      {
        requestId,
        registrationId: registration.id,
        startOverOf,
        carry,
        targetKind,
      },
      deps.now(),
      buildId
    )
  } catch (error) {
    if (carry) deps.runner.dropWorkspace(buildId)
    if (error instanceof RequestReserved)
      return { ok: false, reason: "reserved" }
    if (error instanceof BuildAlreadyActive)
      return {
        ok: false,
        reason: "active",
        buildId: activeBuildOf(deps.db, requestId),
      }
    throw error
  }
  deps.runner.poke()
  return { ok: true, buildId, usageLimited: registration.usageLimited }
}

/** The active build that makes the request's course, if any. */
function activeBuildOf(db: Db, requestId: string): string | null {
  return (
    db
      .select({ id: build.id, state: build.state })
      .from(build)
      .where(
        and(
          eq(build.requestId, requestId),
          eq(build.origin, "app"),
          inArray(build.targetKind, [...COURSE_KINDS])
        )
      )
      .orderBy(desc(build.seq))
      .all()
      .find((b) => ["queued", "building", "paused"].includes(b.state))?.id ??
    null
  )
}

export interface SubmitResult {
  requestId: string
  /** A refusal leaves the request saved as *Not started* (FR-007). */
  build: StartResult
}

/**
 * Saves a request, then starts or queues its build while *Connected*
 * (FR-007). Otherwise the request stays *Not started* and the refusal says
 * which connection action builds it later.
 */
export function submitRequest(deps: ActionDeps, text: string): SubmitResult {
  const requestId = randomUUID()
  deps.db
    .insert(courseRequest)
    .values({ id: requestId, text, createdAt: deps.now() })
    .run()
  // The request is saved: an unexpected failure to read the connection or to
  // queue must not read as a failed submission, or a retry would save the
  // learner's words twice. It stays *Not started*, with Build course on Today.
  let started: StartResult
  try {
    const reg = usable(deps)
    started = reg.ok
      ? enqueue(deps, requestId, reg)
      : { ok: false, reason: "connection", state: reg.state }
  } catch (error) {
    console.error("Couldn't queue the build of a saved request", error)
    started = { ok: false, reason: "unavailable" }
  }
  return { requestId, build: started }
}

/**
 * *Build course* on a saved *Not started* request (FR-007, WF-C1). A request
 * the operator holds stays with the operator (FR-022).
 */
export function buildSavedRequest(
  deps: ActionDeps,
  requestId: string
): StartResult {
  const req = deps.db
    .select()
    .from(courseRequest)
    .where(eq(courseRequest.id, requestId))
    .get()
  if (!req) return { ok: false, reason: "unavailable" }
  const { published, notBuilt } = deps.catalog()
  const builds = deps.db
    .select({
      requestId: build.requestId,
      state: build.state,
      notBuiltReason: build.notBuiltReason,
      finishedAt: build.finishedAt,
    })
    .from(build)
    .where(eq(build.requestId, requestId))
    .all()
  const s = requestStatus(req, published, notBuilt, builds)
  if (s.status === "building")
    return {
      ok: false,
      reason: "active",
      buildId: activeBuildOf(deps.db, requestId),
    }
  if (s.status !== "not_started") return { ok: false, reason: "unavailable" }
  if (s.reservedByOperator) return { ok: false, reason: "reserved" }
  const reg = usable(deps)
  if (!reg.ok) return { ok: false, reason: "connection", state: reg.state }
  return enqueue(deps, requestId, reg)
}

/** A build the learner acts on: in-app only. */
/**
 * The kind a start-over builds: an outline build's, or an app `course`
 * build's that failed before Write, as an outline (v1.2 D18, D38).
 */
function startOverKind(failed: {
  targetKind: string
  stage: string
}): "course" | "outline" {
  if (failed.targetKind === "outline") return "outline"
  return ["key_questions", "scope", "research"].includes(failed.stage)
    ? "outline"
    : "course"
}

function appBuild(db: Db, buildId: string) {
  return (
    db
      .select()
      .from(build)
      .where(and(eq(build.id, buildId), eq(build.origin, "app")))
      .get() ?? null
  )
}

export type ContinueResult =
  | { ok: true }
  /** The pause resumes by itself once the connection is fixed (FR-011). */
  | { ok: false; reason: "automatic"; pauseReason: PauseReason }
  /** No account is active to continue on (WF-D3). */
  | { ok: false; reason: "connection"; state: ConnectionState }
  /** The build is no longer paused. */
  | { ok: false; reason: "not_paused" }

/**
 * *Continue build* on a paused build (FR-011, FR-013):
 *
 * - **Usage limit** — clears the observed limit on the build's registration,
 *   so the next request tries the plan again. If the limit still applies,
 *   the runner pauses the build again at once.
 * - **Different account** — the build continues on the active account's
 *   plan, as the learner just agreed.
 * - **Interrupted** — approves repeating the interrupted step.
 * - **Learner** — moves the build to the back of the queue, *Queued*; the
 *   runner starts it when it reaches the front (v1.4 D32).
 *
 * Lost access and ineligibility resume by themselves once the original
 * account is usable again, so they offer Settings instead.
 */
export function continueBuild(
  deps: ActionDeps,
  buildId: string
): ContinueResult {
  const row = appBuild(deps.db, buildId)
  // A build the runner cannot take yet stays as it is (v1.2 D19): continuing
  // it would leave it *Building* and block the one-running-build rule.
  if (
    !row ||
    row.state !== "paused" ||
    !row.pauseReason ||
    !RUNNABLE_KINDS.includes(row.targetKind)
  )
    return { ok: false, reason: "not_paused" }
  const reason = row.pauseReason
  if (reason === "access_lost" || reason === "not_eligible")
    return { ok: false, reason: "automatic", pauseReason: reason }

  const { state, active } = deps.connection.status()
  if (reason === "different_account" && (state !== "connected" || !active))
    return { ok: false, reason: "connection", state }

  try {
    deps.db.transaction(() => {
      if (reason === "different_account")
        deps.db
          .update(build)
          .set({ registrationId: active!.id, updatedAt: deps.now() })
          .where(eq(build.id, buildId))
          .run()
      // A learner's pause rejoins the queue at its back (v1.4 D32).
      if (reason === "learner")
        deps.db
          .update(build)
          .set({ queueOrder: nextQueueOrder(deps.db) })
          .where(eq(build.id, buildId))
          .run()
      applyEvent(deps.db, buildId, { type: "continue" }, deps.now())
    })
  } catch (error) {
    if (error instanceof TransitionError)
      return { ok: false, reason: "not_paused" }
    throw error
  }
  if (reason === "usage_limit" && row.registrationId)
    deps.connection.clearUsageLimit(row.registrationId)
  if (reason === "interrupted") deps.runner.approveRepeat(buildId)
  deps.runner.poke()
  return { ok: true }
}

export type PauseResult = { ok: true } | { ok: false; reason: "not_pausable" }

/**
 * *Pause build* (v1.4 FR-005, D34). A *Queued* build is paused with `learner`
 * at once. A *Building* build records the request; the runner pauses it
 * before its next new work, and a wait before a retry ends now (D31).
 * Anything else, including a build that published, is refused and writes
 * nothing.
 */
export function pauseBuild(deps: ActionDeps, buildId: string): PauseResult {
  if (!pauseOne(deps, buildId, false))
    return { ok: false, reason: "not_pausable" }
  deps.runner.poke()
  return { ok: true }
}

/**
 * Pauses one build in its own transaction, as *Pause build* does; with
 * `platoToo`, a build Plato paused also becomes the learner's (FR-010).
 * False, writing nothing, when the build cannot be paused now.
 */
function pauseOne(deps: ActionDeps, buildId: string, platoToo: boolean) {
  const row = appBuild(deps.db, buildId)
  if (!row || !RUNNABLE_KINDS.includes(row.targetKind)) return false
  let building: boolean
  try {
    building = deps.db.transaction(() => {
      const { state, pauseReason } = loadBuild(deps.db, buildId)
      if (
        state === "queued" ||
        (platoToo && state === "paused" && pauseReason !== "learner")
      )
        applyEvent(
          deps.db,
          buildId,
          { type: "pause", reason: "learner" },
          deps.now()
        )
      else if (state === "building")
        applyEvent(
          deps.db,
          buildId,
          { type: "request_pause", at: deps.now() },
          deps.now()
        )
      else throw new TransitionError("pause", state)
      return state === "building"
    })
  } catch (error) {
    if (error instanceof TransitionError) return false
    throw error
  }
  // A retry wait ends now (D31); the caller pokes the runner if it must.
  if (building) deps.runner.wakeRetry(buildId)
  return true
}

/** What *Pause all* or *Resume all* did, build by build (v1.4 D35). */
export interface AllResult {
  /** Paused, asked to pause, continued or kept running, in the order taken. */
  changed: string[]
  /** Left as they were: changed meanwhile, or nothing to continue. */
  skipped: string[]
}

/** The active app builds the runner takes, in queue order (v1.4 D36). */
function inQueueOrder(db: Db, states: readonly string[]) {
  return db
    .select({
      id: build.id,
      state: build.state,
      pauseReason: build.pauseReason,
      pauseRequestedAt: build.pauseRequestedAt,
    })
    .from(build)
    .where(
      and(
        eq(build.origin, "app"),
        inArray(build.state, [...states] as BuildState[]),
        inArray(build.targetKind, [...RUNNABLE_KINDS])
      )
    )
    .orderBy(asc(build.queueOrder), asc(build.seq))
    .all()
}

/**
 * *Pause all builds* (v1.4 FR-010): pauses each *Queued*, *Building* or
 * Plato-paused build in its own transaction, as *Pause build* would, and a
 * Plato pause becomes the learner's. A build that changed meanwhile, such as
 * one cancelled in another tab, is skipped. Nothing is stored for "all", so
 * a build started afterwards runs as usual.
 */
export function pauseAll(deps: ActionDeps): AllResult {
  const result: AllResult = { changed: [], skipped: [] }
  for (const b of inQueueOrder(deps.db, ACTIVE_BUILD_STATES)) {
    if (b.state === "paused" && b.pauseReason === "learner") continue
    if (b.state === "building" && b.pauseRequestedAt !== null) continue
    const paused = pauseOne(deps, b.id, true)
    result[paused ? "changed" : "skipped"].push(b.id)
  }
  // A Plato pause at the front no longer holds the queue.
  if (result.changed.length) deps.runner.poke()
  return result
}

/**
 * *Resume all builds* (v1.4 FR-011): continues each *Paused* build in
 * `queue_order`, each in its own transaction, as *Continue* would, so the
 * learner's pauses rejoin the end in the order they had before (D36). A
 * build that changed meanwhile, or whose pause resumes by itself, is
 * skipped; one whose cause remains pauses again when it reaches the front.
 * A learner's pause is also continued for the cause it may have replaced
 * (D38).
 * A *Pausing* build drops its request and keeps running, in its place (D37).
 */
export function resumeAll(deps: ActionDeps): AllResult {
  const result: AllResult = { changed: [], skipped: [] }
  for (const b of inQueueOrder(deps.db, ["paused", "building"])) {
    if (b.state === "building" && b.pauseRequestedAt === null) continue
    const ok =
      b.state === "building"
        ? keepRunning(deps, b.id)
        : b.pauseReason === "learner"
          ? continueLearner(deps, b.id)
          : continueBuild(deps, b.id).ok
    result[ok ? "changed" : "skipped"].push(b.id)
  }
  // Each `continueBuild` pokes the runner; a Pausing build is running.
  return result
}

/**
 * *Continue* on a learner's pause within *Resume all* (v1.4 D38): as
 * `continueBuild`, and also what **Continue** does for the cause a Plato
 * pause that *Pause all* replaced would have had, in the same transaction:
 * the build moves to the active account, its account's observed usage limit
 * is cleared, and a step still `running` (interrupted) is approved to repeat.
 * False, writing nothing, if it is no longer paused by the learner.
 */
function continueLearner(deps: ActionDeps, buildId: string): boolean {
  const { state, active } = deps.connection.status()
  let repeat: boolean
  try {
    repeat = deps.db.transaction(() => {
      const b = loadBuild(deps.db, buildId)
      if (b.state !== "paused" || b.pauseReason !== "learner")
        throw new TransitionError("continue", b.state)
      const own = appBuild(deps.db, buildId)!.registrationId
      // Another account's usage, as Continue on `different_account` agrees.
      const moved = state === "connected" && active && own !== active.id
      applyEvent(deps.db, buildId, { type: "continue" }, deps.now())
      deps.db
        .update(build)
        .set({
          queueOrder: nextQueueOrder(deps.db),
          ...(moved ? { registrationId: active.id } : {}),
        })
        .where(eq(build.id, buildId))
        .run()
      const registrationId = moved ? active.id : own
      // The usage limit, as Continue on `usage_limit` clears it.
      if (active?.usageLimited && active.id === registrationId)
        deps.connection.clearUsageLimit(registrationId)
      // An interrupted step, as Continue on `interrupted` approves it.
      return !!deps.db
        .select({ seq: buildStep.seq })
        .from(buildStep)
        .where(
          and(eq(buildStep.buildId, buildId), eq(buildStep.status, "running"))
        )
        .get()
    })
  } catch (error) {
    if (error instanceof TransitionError) return false
    throw error
  }
  if (repeat) deps.runner.approveRepeat(buildId)
  deps.runner.poke()
  return true
}

/** Drops a *Pausing* build's request; false if it is not *Pausing* now. */
function keepRunning(deps: ActionDeps, buildId: string): boolean {
  try {
    applyEvent(deps.db, buildId, { type: "withdraw_pause" }, deps.now())
    return true
  } catch (error) {
    if (error instanceof TransitionError) return false
    throw error
  }
}

/**
 * *Cancel build* (FR-010): discards a queued, running or paused build
 * unless its publication has committed. The request returns to *Not
 * started*, or for a start-over to its previous *Not built* outcome.
 */
export async function cancelAppBuild(
  deps: ActionDeps,
  buildId: string
): Promise<CancelResult> {
  if (!appBuild(deps.db, buildId)) return { cancelled: false, reason: "ended" }
  return deps.runner.cancel(buildId)
}

/**
 * Whether a build that ended *Not built* offers start-over (FR-010): only
 * after a gate used all its attempts, never after Key questions declined
 * the request, and only while it is still the request's latest outcome.
 */
export function canStartOver(
  db: Db,
  buildId: string,
  notBuilt: readonly Pick<NotBuiltEntry, "requestId" | "decidedAt">[] = []
): boolean {
  return startOverOpen(db, buildId, notBuilt, false)
}

/**
 * Whether a *Not built* build's workspace stays for a start-over to keep its
 * passed stages (FR-010): as `canStartOver`, but also while a start-over of
 * it is queued, running or paused, since cancelling that one offers it again.
 */
export function keepsStartOverFiles(db: Db, buildId: string): boolean {
  return startOverOpen(db, buildId, [], true, true)
}

/**
 * Whether a *Not built* outline build offers a rebuild from a step (v1.4
 * FR-006): as `canStartOver`, but a failure at Scope, Research or Publish
 * counts after any number of attempts, since a failure no attempt can repair
 * stops there (v1.2 D36) and is rebuilt from an earlier step (v1.4 D27).
 */
export function canRebuild(
  db: Db,
  buildId: string,
  notBuilt: readonly Pick<NotBuiltEntry, "requestId" | "decidedAt">[] = []
): boolean {
  return startOverOpen(db, buildId, notBuilt, false, true)
}

function startOverOpen(
  db: Db,
  buildId: string,
  notBuilt: readonly Pick<NotBuiltEntry, "requestId" | "decidedAt">[],
  whileActive: boolean,
  rebuild = false
): boolean {
  const row = appBuild(db, buildId)
  // A lesson or checkpoint is retried on its own, not started over (D18).
  if (!row || row.state !== "not_built" || isPartKind(row.targetKind))
    return false
  // A later `not-built.json` decision is the request's outcome now (a build
  // wins a tie, as in `requestStatus`).
  const at = row.finishedAt ?? 0
  if (
    notBuilt.some(
      (n) => n.requestId === row.requestId && Date.parse(n.decidedAt) > at
    )
  )
    return false
  const failed = db
    .select({ attempts: buildStage.attempts })
    .from(buildStage)
    .where(
      and(
        eq(buildStage.buildId, buildId),
        eq(buildStage.stage, row.stage),
        eq(buildStage.status, "failed")
      )
    )
    .get()
  if (!failed) return false
  // Key questions that failed short of its attempts declined the request: it
  // is never built again (FR-010). A later step can fail for good at once.
  if (
    failed.attempts < MAX_GATE_ATTEMPTS &&
    !(rebuild && row.stage !== "key_questions")
  )
    return false
  // A later build of the same request (not a cancelled one) supersedes it.
  const later = db
    .select({ id: build.id })
    .from(build)
    .where(
      and(
        eq(build.requestId, row.requestId),
        whileActive
          ? notInArray(build.state, ["cancelled", ...ACTIVE_BUILD_STATES])
          : ne(build.state, "cancelled"),
        gt(build.seq, row.seq)
      )
    )
    .get()
  return !later
}

/**
 * The stages a start-over keeps (FR-010): those the failed build passed
 * before the stage that failed, with their files copied to `toId`'s
 * workspace. Null when it must begin at Key questions: the failure was there
 * or at Publish, or the failed build's files are gone.
 */
function carriedStages(
  deps: ActionDeps,
  fromId: string,
  toId: string,
  chosen?: BuildStage
): CarriedStages | null {
  const failed = loadBuild(deps.db, fromId)
  const stage = chosen ?? failed.stage
  const before = BUILD_STAGES.slice(0, BUILD_STAGES.indexOf(stage))
  // A rebuild keeps only steps that passed (v1.4 FR-006).
  if (chosen && before.some((s) => failed.stages[s].status !== "passed"))
    return null
  if (!deps.runner.carryWorkspace(fromId, toId, stage)) return null
  const passed: CarriedStages["passed"] = {}
  for (const s of before) {
    const { attempts, result } = failed.stages[s]
    passed[s] = { attempts, result }
  }
  return { stage, passed }
}

/**
 * *Start over* on a failed build (FR-010): a new build of the same request
 * on the active account's plan. It keeps the stages the failed build passed
 * and begins at the one that failed, with fresh attempts; from Key questions
 * when it cannot. Cancelling it restores the failed build's *Not built*
 * reason.
 */
export function startOver(deps: ActionDeps, buildId: string): StartResult {
  const { published, notBuilt } = deps.catalog()
  if (!canStartOver(deps.db, buildId, notBuilt)) {
    // A start-over already running (a second click, another tab) is the
    // build to follow, not a refusal.
    const failed = appBuild(deps.db, buildId)
    const active = failed ? activeBuildOf(deps.db, failed.requestId) : null
    return active
      ? { ok: false, reason: "active", buildId: active }
      : { ok: false, reason: "unavailable" }
  }
  const row = appBuild(deps.db, buildId)!
  if (published.some((p) => p.requestId === row.requestId))
    return { ok: false, reason: "unavailable" }
  const reg = usable(deps)
  if (!reg.ok) return { ok: false, reason: "connection", state: reg.state }
  return enqueue(deps, row.requestId, reg, buildId, startOverKind(row))
}

/** The steps a rebuild can start from (v1.4 FR-006); Publish never. */
export const REBUILD_STAGES = ["key_questions", "scope", "research"] as const
export type RebuildStage = (typeof REBUILD_STAGES)[number]

/**
 * *Rebuild from a step…* (v1.4 FR-006): a new outline build of the same
 * request on the active account's plan, keeping every step before `stage`
 * with its result and attempts and running `stage` and the rest again, each
 * gate with its three attempts. From Key questions nothing is kept. A
 * _Paused_ build is ended as cancelled in the same transaction that creates
 * the new one; a _Not built_ build keeps its place, as in `startOver`. The
 * new build joins the end of the queue. Refusals write nothing.
 */
export async function rebuildFromStep(
  deps: ActionDeps,
  buildId: unknown,
  stage: unknown
): Promise<StartResult> {
  const refused: StartResult = { ok: false, reason: "unavailable" }
  const row = typeof buildId === "string" ? appBuild(deps.db, buildId) : null
  if (!row || !REBUILD_STAGES.includes(stage as RebuildStage)) return refused
  const chosen = stage as RebuildStage
  // The learner rebuilds an outline build; a lesson or checkpoint keeps
  // **Try again** (v1.4 D27).
  if (row.targetKind !== "outline") return refused
  // A second click or tab finds the build ended by the first rebuild: the
  // one it queued is the build to follow.
  if (row.state === "cancelled") {
    const active = activeBuildOf(deps.db, row.requestId)
    return active ? { ok: false, reason: "active", buildId: active } : refused
  }
  if (row.state !== "paused" && row.state !== "not_built") return refused
  // Only a step that has started can be the start (FR-006).
  if (loadBuild(deps.db, row.id).stages[chosen].attempts < 1) return refused
  const { published, notBuilt } = deps.catalog()
  if (published.some((p) => p.requestId === row.requestId)) return refused
  if (row.state === "not_built" && !canRebuild(deps.db, row.id, notBuilt)) {
    const active = activeBuildOf(deps.db, row.requestId)
    return active ? { ok: false, reason: "active", buildId: active } : refused
  }
  const reg = usable(deps)
  if (!reg.ok) return { ok: false, reason: "connection", state: reg.state }

  const newId = randomUUID()
  const carry =
    chosen === "key_questions"
      ? null
      : carriedStages(deps, row.id, newId, chosen)
  if (chosen !== "key_questions" && !carry) return refused
  const create = () =>
    enqueueBuild(
      deps.db,
      {
        requestId: row.requestId,
        registrationId: reg.id,
        startOverOf: row.id,
        carry,
        targetKind: "outline",
      },
      deps.now(),
      newId
    )
  try {
    if (row.state === "paused") {
      const ended = await deps.runner.replace(row.id, create)
      if (!ended.cancelled) {
        if (carry) deps.runner.dropWorkspace(newId)
        // A second click or tab: the first rebuild is the build to follow.
        const active = activeBuildOf(deps.db, row.requestId)
        return active
          ? { ok: false, reason: "active", buildId: active }
          : refused
      }
    } else create()
  } catch (error) {
    if (carry) deps.runner.dropWorkspace(newId)
    if (error instanceof RequestReserved)
      return { ok: false, reason: "reserved" }
    if (error instanceof BuildAlreadyActive)
      return {
        ok: false,
        reason: "active",
        buildId: activeBuildOf(deps.db, row.requestId),
      }
    throw error
  }
  deps.runner.poke()
  return { ok: true, buildId: newId, usageLimited: reg.usageLimited }
}

export type BuildPartResult =
  | { ok: true; buildId: string }
  /** ChatGPT cannot build now: not connected, not eligible, or at a limit. */
  | { ok: false; reason: "connection" }
  /** The part is built, building, queued, paused or *Not built*, or a
   *  checkpoint's module is not built yet. */
  | { ok: false; reason: "not_planned" }
  | { ok: false; reason: "unavailable" }

/**
 * *Build lesson* or *Build checkpoint* on *Syllabus* (v1.2 FR-003, D44(c)):
 * queues a _Planned_ part of an in-app course. Nothing it refuses is an
 * error to show; the page shows the status and connection action instead.
 */
export function buildPart(
  deps: ActionDeps,
  courseId: string,
  kind: "lesson" | "checkpoint",
  id: string
): BuildPartResult {
  const reg = usable(deps)
  if (!reg.ok || reg.usageLimited) return { ok: false, reason: "connection" }
  const course = deps.course?.(courseId) ?? null
  if (!course?.course.lessonOutlines)
    return { ok: false, reason: "unavailable" }
  let buildId: string | null
  try {
    buildId = deps.db.transaction((tx) =>
      queuePartByHand(tx, course, kind, id, reg.id, deps.now())
    )
  } catch (error) {
    console.error(`Couldn't queue the build of ${kind} ${id}`, error)
    return { ok: false, reason: "unavailable" }
  }
  if (!buildId) return { ok: false, reason: "not_planned" }
  deps.runner.poke()
  return { ok: true, buildId }
}

export type TryAgainResult =
  | { ok: true; buildId: string }
  /** ChatGPT cannot build now: not connected, not eligible, or at a limit. */
  | { ok: false; reason: "connection" }
  /** The part is not _Not built_: built, building, queued, paused or planned. */
  | { ok: false; reason: "not_failed" }
  | { ok: false; reason: "unavailable" }

/**
 * *Try again* on a lesson or checkpoint that ended _Not built_ (v1.2 FR-006,
 * D47), once the learner confirmed it uses plan usage again: rebuilds only
 * that target, with fresh attempts.
 */
export function tryAgain(
  deps: ActionDeps,
  courseId: string,
  kind: "lesson" | "checkpoint",
  id: string
): TryAgainResult {
  const reg = usable(deps)
  if (!reg.ok || reg.usageLimited) return { ok: false, reason: "connection" }
  const course = deps.course?.(courseId) ?? null
  if (!course?.course.lessonOutlines)
    return { ok: false, reason: "unavailable" }
  let buildId: string | null
  try {
    buildId = deps.db.transaction((tx) =>
      queueRetry(tx, course, kind, id, reg.id, deps.now())
    )
  } catch (error) {
    console.error(`Couldn't queue ${kind} ${id} again`, error)
    return { ok: false, reason: "unavailable" }
  }
  if (!buildId) return { ok: false, reason: "not_failed" }
  deps.runner.poke()
  return { ok: true, buildId }
}
