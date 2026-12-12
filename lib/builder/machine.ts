// The build state machine (spec FR-008–FR-018). Pure: it takes a snapshot and
// an event and returns the next snapshot plus a plain-language activity line,
// or throws `TransitionError`. The step store applies the result in one
// transaction, so the app runner and the operator CLI share these rules.

import {
  BUILD_STAGES,
  CONTINUE_REQUIRED,
  MAX_GATE_ATTEMPTS,
  isActiveBuildState,
  type BuildStage,
  type BuildState,
  type TargetKind,
  type PauseReason,
  type StageStatus,
} from "./types"

export interface StageSnapshot {
  status: StageStatus
  attempts: number
  result: unknown
}

export interface BuildSnapshot {
  /** What the build publishes (v1.2 D13). */
  targetKind: TargetKind
  /** The lesson or module a `lesson` or `checkpoint` build adds. */
  targetId: string | null
  state: BuildState
  stage: BuildStage
  pauseReason: PauseReason | null
  /** When the learner asked to pause this *Building* build, or null (v1.4 FR-005). */
  pauseRequestedAt: number | null
  notBuiltReason: string | null
  courseId: string | null
  /** Thousandths; never decreases (FR-014). */
  progress: number
  stages: Record<BuildStage, StageSnapshot>
}

export type BuildEvent =
  /** The runner takes a queued build, or resumes one after a restart. */
  | { type: "start" }
  /** A queued or running build stops for a reason in FR-011. */
  | { type: "pause"; reason: PauseReason }
  /** The cause cleared by itself: only reasons that need no Continue. */
  | { type: "resume" }
  /**
   * The learner asked to pause a running build (v1.4 FR-005). Only a
   * *Building* build takes it; the runner pauses it before its next new work.
   */
  | { type: "request_pause"; at: number }
  /**
   * *Resume all* on a *Pausing* build (v1.4 FR-011, D37): the request is
   * dropped and the build keeps running.
   */
  | { type: "withdraw_pause" }
  /** The learner chose Continue (FR-011). */
  | { type: "continue" }
  /** The current stage's gate passed. Publish also names the course. */
  | { type: "gate_passed"; result?: unknown; courseId?: string }
  /** The current gate failed; the reason is shown if it was the last attempt. */
  | { type: "gate_failed"; reason: string; final?: boolean }
  /** Key questions declined the request (FR-017). */
  | { type: "decline"; reason: string }
  /** A committed step moved the current stage forward (FR-014). */
  | { type: "step"; stepsInAttempt: number }
  /**
   * Recovery found the course committed to the catalog, but the build had
   * not recorded it (plan: In-app publication). Ends the build *Done* from
   * any active state at Publish: the course is already openable.
   */
  | { type: "published"; courseId: string }
  | { type: "cancel" }

export class TransitionError extends Error {
  override name = "TransitionError"
  constructor(
    readonly event: BuildEvent["type"],
    readonly from: BuildState
  ) {
    super(`Cannot ${event} a ${from} build`)
  }
}

export const STAGE_LABELS: Record<BuildStage, string> = {
  key_questions: "Key questions",
  scope: "Scope",
  research: "Research",
  write: "Write",
  check: "Check",
  publish: "Publish",
}

const PAUSE_MESSAGES: Record<PauseReason, string> = {
  usage_limit: "Paused: the usage limit was reached",
  access_lost: "Paused: ChatGPT access is not available",
  not_eligible: "Paused: ChatGPT refused usage for this account",
  different_account: "Paused: a different ChatGPT account is active",
  interrupted: "Paused: the interrupted work needs approval to repeat",
  learner: "Paused by the learner",
}

/** A new build: every stage waiting, nothing done (FR-017). */
export function initialSnapshot(
  targetKind: TargetKind = "course"
): BuildSnapshot {
  return {
    targetKind,
    targetId: null,
    state: "queued",
    stage: BUILD_STAGES[0],
    pauseReason: null,
    pauseRequestedAt: null,
    notBuiltReason: null,
    courseId: null,
    progress: 0,
    stages: Object.fromEntries(
      BUILD_STAGES.map((s) => [
        s,
        { status: "waiting", attempts: 0, result: null },
      ])
    ) as Record<BuildStage, StageSnapshot>,
  }
}

const STAGE_WIDTH = 1000 / BUILD_STAGES.length

/**
 * Displayed progress: the passed stages, plus up to 90% of the current stage
 * as its steps commit. Never below `prev`, so a gate retry (*Fixing*) does not
 * move it back (FR-014, Edge Cases).
 */
export function progressAt(
  prev: number,
  stage: BuildStage,
  stepsInAttempt = 0
): number {
  const base = BUILD_STAGES.indexOf(stage) * STAGE_WIDTH
  const within = STAGE_WIDTH * 0.9 * (1 - 1 / (1 + stepsInAttempt / 4))
  return Math.max(prev, Math.min(999, Math.floor(base + within)))
}

export interface Transition {
  next: BuildSnapshot
  /** The activity log line for this change, or null for a silent update. */
  activity: string | null
}

/**
 * Applies one event, or throws `TransitionError` if it is not allowed. A build
 * that is no longer *Building* has no pause request (v1.4 FR-005).
 */
export function transition(b: BuildSnapshot, e: BuildEvent): Transition {
  const t = apply(b, e)
  if (t.next.state !== "building" && t.next.pauseRequestedAt !== null)
    t.next = { ...t.next, pauseRequestedAt: null }
  return t
}

function apply(b: BuildSnapshot, e: BuildEvent): Transition {
  const refuse = () => {
    throw new TransitionError(e.type, b.state)
  }
  const next: BuildSnapshot = {
    ...b,
    stages: { ...b.stages, [b.stage]: { ...b.stages[b.stage] } },
  }
  const cur = next.stages[next.stage]
  const label = STAGE_LABELS[b.stage]
  // A stage that is not passed or failed runs, or fixes after a failed attempt.
  const running = (): StageStatus => (cur.attempts > 1 ? "fixing" : "running")

  switch (e.type) {
    case "start": {
      if (b.state !== "queued") refuse()
      next.state = "building"
      if (cur.status === "waiting") cur.attempts = 1
      cur.status = running()
      return { next, activity: `Started ${label}` }
    }
    case "pause": {
      if (
        b.state !== "queued" &&
        b.state !== "building" &&
        b.state !== "paused"
      )
        refuse()
      // A paused build keeps any reason that needs Continue: a cause that
      // clears by itself must not mask it (FR-013).
      if (
        b.state === "paused" &&
        CONTINUE_REQUIRED.has(b.pauseReason!) &&
        !CONTINUE_REQUIRED.has(e.reason)
      )
        return { next: b, activity: null }
      // A cause that clears by itself must not resume a build the learner
      // asked to pause either (FR-005): it waits for Continue as `learner`.
      const reason =
        b.pauseRequestedAt !== null && !CONTINUE_REQUIRED.has(e.reason)
          ? "learner"
          : e.reason
      if (b.state === "paused" && b.pauseReason === reason)
        return { next: b, activity: null }
      next.state = "paused"
      next.pauseReason = reason
      if (cur.status !== "waiting") cur.status = "paused"
      return { next, activity: PAUSE_MESSAGES[reason] }
    }
    case "request_pause": {
      if (b.state !== "building") refuse()
      // Asking twice keeps the first time.
      if (b.pauseRequestedAt !== null) return { next: b, activity: null }
      next.pauseRequestedAt = e.at
      return { next, activity: "Pause requested" }
    }
    case "withdraw_pause": {
      if (b.state !== "building" || b.pauseRequestedAt === null) refuse()
      next.pauseRequestedAt = null
      return { next, activity: "Continued by the learner" }
    }
    case "resume":
    case "continue": {
      if (b.state !== "paused") refuse()
      if (e.type === "resume" && CONTINUE_REQUIRED.has(b.pauseReason!)) refuse()
      next.pauseReason = null
      // A learner's pause rejoins the queue; `start` resumes the stage with
      // its attempts when the build reaches the front (v1.4 D32).
      if (e.type === "continue" && b.pauseReason === "learner") {
        next.state = "queued"
        return { next, activity: "Continued by the learner" }
      }
      next.state = "building"
      if (cur.status === "waiting") cur.attempts = 1
      cur.status = running()
      return {
        next,
        activity:
          e.type === "continue" ? "Continued by the learner" : "Resumed",
      }
    }
    case "step": {
      if (b.state !== "building") refuse()
      next.progress = progressAt(b.progress, b.stage, e.stepsInAttempt)
      return { next, activity: null }
    }
    case "gate_passed": {
      if (b.state !== "building") refuse()
      cur.status = "passed"
      cur.result = e.result ?? null
      const i = BUILD_STAGES.indexOf(b.stage)
      if (i === BUILD_STAGES.length - 1) {
        if (!e.courseId) refuse()
        next.state = "done"
        next.courseId = e.courseId!
        next.progress = 1000
        return { next, activity: `${label} passed. The course is ready` }
      }
      // An outline has nothing to write or check (v1.2 D28).
      const stage =
        b.targetKind === "outline" && b.stage === "research"
          ? "publish"
          : BUILD_STAGES[i + 1]
      next.stage = stage
      next.stages[stage] = {
        ...b.stages[stage],
        status: "running",
        attempts: 1,
      }
      next.progress = progressAt(b.progress, stage)
      return { next, activity: `${label} passed` }
    }
    case "gate_failed": {
      if (b.state !== "building") refuse()
      // A `final` failure is one no attempt can repair (v1.2 D36).
      if (e.final || cur.attempts >= MAX_GATE_ATTEMPTS) {
        cur.status = "failed"
        next.state = "not_built"
        next.notBuiltReason = e.reason
        return { next, activity: `${label} failed: ${e.reason}` }
      }
      cur.attempts += 1
      cur.status = "fixing"
      return {
        next,
        activity: `${label} needs another attempt: ${e.reason}`,
      }
    }
    case "published": {
      if (!isActiveBuildState(b.state) || b.stage !== "publish") refuse()
      cur.status = "passed"
      cur.result = { courseId: e.courseId }
      if (cur.attempts === 0) cur.attempts = 1
      next.state = "done"
      next.pauseReason = null
      next.courseId = e.courseId
      next.progress = 1000
      return { next, activity: `${label} passed. The course is ready` }
    }
    case "decline": {
      if (b.state !== "building" || b.stage !== "key_questions") refuse()
      cur.status = "failed"
      next.state = "not_built"
      next.notBuiltReason = e.reason
      return { next, activity: `The request was declined: ${e.reason}` }
    }
    case "cancel": {
      if (!isActiveBuildState(b.state)) refuse()
      next.state = "cancelled"
      next.pauseReason = null
      return { next, activity: "Cancelled" }
    }
  }
}
