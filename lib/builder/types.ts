// The shared builder's vocabulary (spec FR-008–FR-018): build states, the six
// stages and their statuses, pause reasons, and step kinds. Framework-free, so
// the app runner and the database schema share one list.
//
// No `@/` imports: drizzle-kit loads this file through `lib/db/schema.ts`.

/**
 * Where a build ran (FR-021). Every build runs in the app since v1.5, whose
 * migration 0011 deleted the others; the value stays for `build.origin`'s
 * CHECK, which only a rebuild of `build` could narrow (v1.2 D14).
 */
export const BUILD_ORIGINS = ["app", "operator"] as const
export type BuildOrigin = (typeof BUILD_ORIGINS)[number]

/**
 * A build's lifecycle. *Queued*, *Building* and *Paused* are active (FR-009);
 * a request has at most one active build (FR-008). *Cancelled* builds are kept
 * for their activity log but never count towards the request's status (FR-010).
 */
export const BUILD_STATES = [
  "queued",
  "building",
  "paused",
  "done",
  "not_built",
  "cancelled",
] as const
export type BuildState = (typeof BUILD_STATES)[number]

export const ACTIVE_BUILD_STATES = [
  "queued",
  "building",
  "paused",
] as const satisfies readonly BuildState[]
export type ActiveBuildState = (typeof ACTIVE_BUILD_STATES)[number]

export function isActiveBuildState(s: BuildState): s is ActiveBuildState {
  return (ACTIVE_BUILD_STATES as readonly BuildState[]).includes(s)
}

/** The six ordered stages (FR-017). */
export const BUILD_STAGES = [
  "key_questions",
  "scope",
  "research",
  "write",
  "check",
  "publish",
] as const
export type BuildStage = (typeof BUILD_STAGES)[number]

/** The steps a rebuild can start from (v1.4 FR-006); Publish never. */
export const REBUILD_STAGES = ["key_questions", "scope", "research"] as const
export type RebuildStage = (typeof REBUILD_STAGES)[number]

/** A stage's status (FR-018). */
export const STAGE_STATUSES = [
  "waiting",
  "running",
  "fixing",
  "paused",
  "passed",
  "failed",
] as const
export type StageStatus = (typeof STAGE_STATUSES)[number]

/**
 * What a build publishes (v1.2 D13). `course` is a whole course, as before
 * v1.2; `outline` is a course's outline; `lesson` and `checkpoint` add one
 * part to an outline course.
 */
export const TARGET_KINDS = [
  "course",
  "outline",
  "lesson",
  "checkpoint",
] as const
export type TargetKind = (typeof TARGET_KINDS)[number]

/** The kinds that publish part of a course, named by a target id. */
export const PART_KINDS = [
  "lesson",
  "checkpoint",
] as const satisfies readonly TargetKind[]
export type PartKind = (typeof PART_KINDS)[number]

/** The kinds that make a request's course; one is active at a time (D15). */
export const COURSE_KINDS = [
  "course",
  "outline",
] as const satisfies readonly TargetKind[]

export function isPartKind(kind: TargetKind): kind is PartKind {
  return (PART_KINDS as readonly TargetKind[]).includes(kind)
}

/** Each gate has at most three attempts, including the first (FR-018). */
export const MAX_GATE_ATTEMPTS = 3

/** Why a build is *Paused* (FR-011). */
export const PAUSE_REASONS = [
  /** Plan or app usage limit. Waits for Continue. */
  "usage_limit",
  /** Disconnected, plan usage off, or access lost. Resumes automatically. */
  "access_lost",
  /** Account or workspace ineligible. Resumes automatically. */
  "not_eligible",
  /** Another account is active. Waits for Continue. */
  "different_account",
  /** Extended outage, or an interrupted step that needs approval to repeat. */
  "interrupted",
  /** The learner paused the build (v1.4 FR-005). Waits for Continue. */
  "learner",
] as const
export type PauseReason = (typeof PAUSE_REASONS)[number]

/**
 * Reasons that wait for the learner's Continue. Changing the active
 * registration alone never clears them (FR-013).
 */
export const CONTINUE_REQUIRED: ReadonlySet<PauseReason> = new Set([
  "usage_limit",
  "different_account",
  "interrupted",
  "learner",
])

/** A step is one model request or tool use (spec Key Entities). */
export const STEP_KINDS = ["model", "tool"] as const
export type StepKind = (typeof STEP_KINDS)[number]

/**
 * *Running* until its result commits. A step still *Running* when the runner
 * starts was interrupted; `tries` says how often it has started (FR-013).
 */
export const STEP_STATUSES = ["running", "committed"] as const
export type StepStatus = (typeof STEP_STATUSES)[number]

/** What an activity log entry records (FR-015, FR-019). */
export const ACTIVITY_KINDS = [
  "step",
  "problem",
  "retry",
  "fix",
  "status",
] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]
