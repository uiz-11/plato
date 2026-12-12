// The durable build store (spec FR-013, FR-018, FR-019). Every state change
// and every committed step lands in one transaction with its activity entry,
// so a restart finds either the step's result or the step still *Running*.
//
// Steps replay by position. A stage attempt runs its code from the top; steps
// already committed return their saved result without running, so the code
// takes the same path and only the first unfinished step does real work.

import { and, asc, eq, max, sql } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { build, buildActivity, buildStage, buildStep } from "@/lib/db/schema"

import {
  initialSnapshot,
  progressAt,
  STAGE_LABELS,
  transition,
  type BuildEvent,
  type BuildSnapshot,
} from "./machine"
import {
  BUILD_STAGES,
  isPartKind,
  type ActivityKind,
  type BuildOrigin,
  type BuildStage,
  type StepKind,
  type TargetKind,
} from "./types"

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
export type Conn = Db | Tx

/**
 * Runs in the transaction that ends a build *Done*, so what follows a
 * publication commits with it (v1.2 D39, D44).
 */
export type DoneHook = (
  tx: Conn,
  buildId: string,
  next: BuildSnapshot,
  at: number
) => void

export interface NewBuild {
  id: string
  requestId: string
  origin: BuildOrigin
  registrationId?: string | null
  startOverOf?: string | null
  /** Defaults to `course`. */
  targetKind?: TargetKind
  /** For a `lesson` or `checkpoint` build: what it adds, and to which course. */
  targetId?: string | null
  courseId?: string | null
}

/**
 * A start-over that keeps the stages the failed build passed (FR-010): the
 * new build begins at `stage`, and each earlier stage keeps its result.
 */
export interface CarriedStages {
  stage: BuildStage
  passed: Partial<Record<BuildStage, { attempts: number; result: unknown }>>
}

/**
 * Queues a build at the back, with a *Waiting* row for every stage, or
 * *Passed* for the stages a start-over carries. A lesson or checkpoint build
 * begins at Write (v1.2 D16).
 */
export function createBuild(
  db: Conn,
  b: NewBuild,
  at: number,
  carry: CarriedStages | null = null
): void {
  db.transaction((tx) => {
    const last = tx
      .select({ seq: max(build.seq) })
      .from(build)
      .get()
    const first =
      carry?.stage ??
      (b.targetKind && isPartKind(b.targetKind) ? "write" : null)
    tx.insert(build)
      .values({
        ...b,
        seq: (last?.seq ?? 0) + 1,
        queueOrder: nextQueueOrder(tx),
        ...(first ? { stage: first, progress: progressAt(0, first) } : {}),
        createdAt: at,
        updatedAt: at,
      })
      .run()
    tx.insert(buildStage)
      .values(
        BUILD_STAGES.map((stage) => {
          const kept = carry?.passed[stage]
          return kept
            ? {
                buildId: b.id,
                stage,
                status: "passed" as const,
                attempts: kept.attempts,
                result: kept.result,
                startedAt: at,
                endedAt: at,
                updatedAt: at,
              }
            : { buildId: b.id, stage, updatedAt: at }
        })
      )
      .run()
    appendActivity(tx, b.id, at, "status", "Queued")
    if (carry) {
      const kept = BUILD_STAGES.filter((s) => carry.passed[s])
        .map((s) => STAGE_LABELS[s])
        .join(", ")
      appendActivity(
        tx,
        b.id,
        at,
        "status",
        `Kept ${kept} from the earlier build; starting at ${STAGE_LABELS[carry.stage]}`
      )
    }
  })
}

/**
 * The back of the queue: after every other build, whatever **Continue** has
 * moved (v1.4 D19, D21). Read in the transaction that writes it.
 */
export function nextQueueOrder(db: Conn): number {
  const last = db
    .select({ seq: max(build.seq), order: max(build.queueOrder) })
    .from(build)
    .get()
  return Math.max(last?.seq ?? 0, last?.order ?? 0) + 1
}

export function loadBuild(db: Conn, id: string): BuildSnapshot {
  const row = db.select().from(build).where(eq(build.id, id)).get()
  if (!row) throw new Error(`No build ${id}`)
  const snap = initialSnapshot()
  for (const s of db
    .select()
    .from(buildStage)
    .where(eq(buildStage.buildId, id))
    .all())
    snap.stages[s.stage] = {
      status: s.status,
      attempts: s.attempts,
      result: s.result ?? null,
    }
  return {
    ...snap,
    targetKind: row.targetKind,
    targetId: row.targetId,
    state: row.state,
    stage: row.stage,
    pauseReason: row.pauseReason,
    pauseRequestedAt: row.pauseRequestedAt,
    notBuiltReason: row.notBuiltReason,
    courseId: row.courseId,
    progress: row.progress,
  }
}

/**
 * Applies one machine event and its activity entry atomically. Throws
 * `TransitionError` and writes nothing if the event is not allowed.
 */
export function applyEvent(
  db: Db,
  id: string,
  event: BuildEvent,
  at: number,
  onDone?: DoneHook
): BuildSnapshot {
  return db.transaction((tx) => {
    const before = onDone ? loadBuild(tx, id).state : null
    const next = applyIn(tx, id, event, at)
    if (onDone && before !== "done" && next.state === "done")
      onDone(tx, id, next, at)
    return next
  })
}

function applyIn(
  tx: Tx,
  id: string,
  event: BuildEvent,
  at: number
): BuildSnapshot {
  const prev = loadBuild(tx, id)
  const { next, activity } = transition(prev, event)
  if (next === prev) return prev
  const ended = ["done", "not_built", "cancelled"].includes(next.state)
  tx.update(build)
    .set({
      state: next.state,
      stage: next.stage,
      pauseReason: next.pauseReason,
      pauseRequestedAt: next.pauseRequestedAt,
      notBuiltReason: next.notBuiltReason,
      courseId: next.courseId,
      progress: next.progress,
      ...(next.state === "building"
        ? { startedAt: sql`coalesce(${build.startedAt}, ${at})` }
        : {}),
      // Any committed step or state change counts as progress for the
      // 5-minute stall (FR-015), except pausing.
      ...(next.state !== "paused" ? { progressAt: at } : {}),
      ...(ended ? { finishedAt: at } : {}),
      updatedAt: at,
    })
    .where(eq(build.id, id))
    .run()
  for (const stage of BUILD_STAGES) {
    const a = prev.stages[stage]
    const b = next.stages[stage]
    if (a === b) continue
    if (
      a.status === b.status &&
      a.attempts === b.attempts &&
      a.result === b.result
    )
      continue
    const settled = b.status === "passed" || b.status === "failed"
    tx.update(buildStage)
      .set({
        status: b.status,
        attempts: b.attempts,
        result: b.result,
        ...(a.attempts === 0 && b.attempts > 0 ? { startedAt: at } : {}),
        ...(settled ? { endedAt: at } : {}),
        updatedAt: at,
      })
      .where(and(eq(buildStage.buildId, id), eq(buildStage.stage, stage)))
      .run()
  }
  if (activity) appendActivity(tx, id, at, "status", activity, prev.stage)
  return next
}

/** Appends a plain-language entry. Never pass credentials or account IDs. */
export function appendActivity(
  db: Conn,
  buildId: string,
  at: number,
  kind: ActivityKind,
  message: string,
  stage: BuildStage | null = null,
  stepSeq: number | null = null
): void {
  db.insert(buildActivity)
    .values({ buildId, at, kind, message, stage, stepSeq })
    .run()
}

// ---------------------------------------------------------------------------
// Steps

export interface StepDef<R> {
  kind: StepKind
  /** The tool or model task, such as `web.fetch` or `draft outline`. */
  name: string
  /** Input history and tool state, saved so an interrupted step can repeat. */
  state?: unknown
  /** Plain-language activity for the committed step (FR-015). */
  activity: string | ((result: R) => string)
  /**
   * Whether an interrupted run may repeat without asking. Repeating costs
   * plan usage but is otherwise safe for model and tool steps (FR-013).
   */
  repeatable?: boolean
}

export interface StepOutcome<R> {
  result: R
  /** The conversation state to continue from, if the step returned one. */
  state: unknown
  /** True when the result came from the store, not from running the step. */
  replayed: boolean
}

/** An interrupted step needs the learner's Continue before it repeats. */
export class StepNeedsApproval extends Error {
  override name = "StepNeedsApproval"
  constructor(readonly seq: number) {
    super(`Step ${seq} was interrupted and needs approval to repeat`)
  }
}

/** The stage code asked for a different step than the one saved: a defect. */
export class ReplayMismatch extends Error {
  override name = "ReplayMismatch"
}

/** The build is not *Building*, so no new step may run. */
export class BuildNotRunning extends Error {
  override name = "BuildNotRunning"
  constructor(readonly state: string) {
    super(`The build is ${state}, so no new step may run`)
  }
}

/** A value as a JSON column returns it: `undefined` becomes null. */
function asStored(v: unknown): unknown {
  return v === undefined ? null : JSON.parse(JSON.stringify(v))
}

/** An interrupted step repeats automatically once (plan; FR-013). */
const AUTO_TRIES = 2

export interface StepStoreOptions {
  now: () => number
  /**
   * The learner chose Continue on an *Interrupted* pause, so the next
   * interrupted step may repeat once more. Used at most once.
   */
  approveRepeat?: boolean
}

/**
 * Runs the steps of one build's current stage attempt, replaying what is
 * already committed. One instance per runner process and attempt.
 */
export class StepStore {
  private cursor = 0
  private stage: BuildStage = BUILD_STAGES[0]
  private attempt = 0
  private approved: boolean
  /** The approval to repeat an interrupted step is still unused (FR-013). */
  get approvalUnused(): boolean {
    return this.approved
  }
  /** Steps started in this process; running them again is a retry, not a restart. */
  private readonly live = new Set<number>()

  constructor(
    private readonly db: Db,
    readonly buildId: string,
    private readonly opts: StepStoreOptions
  ) {
    this.approved = opts.approveRepeat ?? false
  }

  /**
   * Positions the store at the first step of the build's current stage
   * attempt. Call before running the attempt's code from the top.
   */
  beginAttempt(): void {
    const snap = loadBuild(this.db, this.buildId)
    this.stage = snap.stage
    this.attempt = snap.stages[snap.stage].attempts
    const first = this.db
      .select({ seq: buildStep.seq })
      .from(buildStep)
      .where(
        and(
          eq(buildStep.buildId, this.buildId),
          eq(buildStep.stage, this.stage),
          eq(buildStep.attempt, this.attempt)
        )
      )
      .orderBy(asc(buildStep.seq))
      .get()
    const last = this.db
      .select({ seq: max(buildStep.seq) })
      .from(buildStep)
      .where(eq(buildStep.buildId, this.buildId))
      .get()?.seq
    this.cursor = first?.seq ?? (last ?? 0) + 1
  }

  /**
   * Runs one step, or returns its saved result. A step still *Running* from
   * an earlier process was interrupted: it repeats once automatically, then
   * only after approval (`StepNeedsApproval`). A failure leaves the step
   * *Running* and logs the problem; calling `run` again repeats it in place,
   * or replaces it with a different step. New work needs a *Building* build
   * (`BuildNotRunning`); committed steps replay in any state.
   */
  async run<R>(
    def: StepDef<R>,
    exec: (state: unknown) => Promise<{
      result: R
      state?: unknown
      /** A model request's token usage; a replay never counts it again (T014). */
      usage?: Record<string, unknown> | null
      /** The model that answered a model request (D11). */
      model?: string | null
    }>
  ): Promise<StepOutcome<R>> {
    if (this.attempt === 0) throw new Error("Call beginAttempt() first")
    const seq = this.cursor++
    const where = and(
      eq(buildStep.buildId, this.buildId),
      eq(buildStep.seq, seq)
    )
    const saved = this.db.select().from(buildStep).where(where).get()
    const at = () => this.opts.now()
    const same =
      !!saved &&
      saved.stage === this.stage &&
      saved.attempt === this.attempt &&
      saved.kind === def.kind &&
      saved.name === def.name

    // Only a committed step binds the replay: its result was used.
    if (saved?.status === "committed") {
      if (!same)
        throw new ReplayMismatch(
          `Step ${seq} was saved as ${saved.kind} ${saved.name}, not ${def.kind} ${def.name}`
        )
      return {
        result: saved.result as R,
        state: saved.state ?? null,
        replayed: true,
      }
    }

    // New work from here on: only a *Building* build may spend usage, so a
    // paused or cancelled build starts no model request (SC-003).
    const { state: buildState, pauseRequestedAt } = loadBuild(
      this.db,
      this.buildId
    )
    if (buildState !== "building") throw new BuildNotRunning(buildState)
    // A learner's pause lands before new work, never inside a call (v1.4 D20).
    if (pauseRequestedAt !== null) {
      applyEvent(
        this.db,
        this.buildId,
        { type: "pause", reason: "learner" },
        at()
      )
      throw new BuildNotRunning("paused")
    }

    if (saved && same) {
      if (!this.live.has(seq)) {
        const repeatable = def.repeatable ?? true
        if (!this.approved && (!repeatable || saved.tries >= AUTO_TRIES))
          throw new StepNeedsApproval(seq)
        this.approved = false
        this.db.transaction((tx) => {
          tx.update(buildStep)
            .set({ tries: saved.tries + 1, startedAt: at() })
            .where(where)
            .run()
          appendActivity(
            tx,
            this.buildId,
            at(),
            "retry",
            `Repeating ${def.name} after an interruption`,
            this.stage,
            seq
          )
        })
      }
    } else if (saved) {
      // An unfinished step the code no longer asks for, such as a fallback
      // after a refused tool. Nothing used its result, so this step replaces it.
      this.db
        .update(buildStep)
        .set({
          stage: this.stage,
          attempt: this.attempt,
          kind: def.kind,
          name: def.name,
          tries: 1,
          state: def.state ?? null,
          startedAt: at(),
        })
        .where(where)
        .run()
    } else {
      this.db
        .insert(buildStep)
        .values({
          buildId: this.buildId,
          seq,
          stage: this.stage,
          attempt: this.attempt,
          kind: def.kind,
          name: def.name,
          state: def.state ?? null,
          startedAt: at(),
        })
        .run()
    }
    this.live.add(seq)
    const input = same ? saved!.state : (def.state ?? null)

    let out: Awaited<ReturnType<typeof exec>>
    let result: R
    let state: unknown
    try {
      out = await exec(input)
      // Return what a replay would: the values as stored in JSON.
      result = asStored(out.result) as R
      state = out.state === undefined ? input : asStored(out.state)
    } catch (error) {
      this.cursor = seq // a retry runs this step again
      appendActivity(
        this.db,
        this.buildId,
        at(),
        "problem",
        `${def.name} did not finish`,
        this.stage,
        seq
      )
      throw error
    }

    const message =
      typeof def.activity === "function"
        ? def.activity(out.result)
        : def.activity
    this.db.transaction((tx) => {
      const now = at()
      tx.update(buildStep)
        .set({
          status: "committed",
          result,
          state,
          usage: out.usage ?? null,
          model: out.model ?? null,
          committedAt: now,
        })
        .where(and(eq(buildStep.buildId, this.buildId), eq(buildStep.seq, seq)))
        .run()
      appendActivity(tx, this.buildId, now, "step", message, this.stage, seq)
      const snap = loadBuild(tx, this.buildId)
      if (snap.state === "building") {
        const committed = tx
          .select({ n: sql<number>`count(*)` })
          .from(buildStep)
          .where(
            and(
              eq(buildStep.buildId, this.buildId),
              eq(buildStep.stage, this.stage),
              eq(buildStep.attempt, this.attempt),
              eq(buildStep.status, "committed")
            )
          )
          .get()!.n
        applyIn(
          tx,
          this.buildId,
          { type: "step", stepsInAttempt: committed },
          now
        )
      }
    })
    return { result, state, replayed: false }
  }

  /** Logs a retry of the step that just failed in this process (FR-013). */
  noteRetry(reason: string): void {
    appendActivity(
      this.db,
      this.buildId,
      this.opts.now(),
      "retry",
      reason,
      this.stage,
      this.cursor
    )
  }
}
