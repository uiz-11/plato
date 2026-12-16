// Lesson, checkpoint, course and request statuses, numbering, last used and
// the next target (§7.3, §7.6, §7.9). All derived from progress rows; never
// stored (§14).

import type { Course, Module, PublishedEntry } from "@/lib/content/schema"

import {
  isActiveBuildState,
  MAX_GATE_ATTEMPTS,
  type ActiveBuildState,
  type BuildOrigin,
  type BuildStage,
  type BuildState,
  type PartKind,
  type TargetKind,
} from "@/lib/builder/types"

import type { Day, LessonPosition, SelfMark } from "./types"

/** The `lesson_progress` columns the engine reads and writes (§6). */
export interface LessonProgress {
  lessonId: string
  skipped: boolean
  position: LessonPosition | null
  recallText: string | null
  recallTicked: string[] | null
  recallQueue: string[] | null
  lastSessionId: string | null
  completedAt: number | null
  completedDay: Day | null
  updatedAt: number
}

/** One course's content with the learner's progress in it. */
export interface CourseProgress {
  course: Course
  /** `lesson_progress` rows by lesson id. No row means *Not started*. */
  lessons: ReadonlyMap<string, LessonProgress>
  /**
   * Checkpoint exercise ids with a non-retry attempt, from every session.
   * Exercise ids are unique within a course, so one set serves all modules.
   */
  checkpointAnswered: ReadonlySet<string>
  /**
   * What the course holds (v1.2 D29): built lesson ids and the module ids of
   * built checkpoints. A course built whole holds every lesson and checkpoint.
   */
  builtLessons: ReadonlySet<string>
  builtCheckpoints: ReadonlySet<string>
}

export type LessonStatus =
  "not_started" | "in_progress" | "completed" | "skipped"
export type CheckpointStatus = "locked" | "open" | "done"
export type CourseStatus = "ready" | "in_progress" | "complete"
/**
 * v1's *Requested* is v1.1's *Not started* (spec FR-009). A request with a
 * *Queued*, *Building* or *Paused* build is *Building*.
 */
export type RequestStatus =
  "not_started" | "building" | "not_built" | "published"

/** What a session works on inside its course (§7.6). */
export type Target =
  | { kind: "lesson"; lessonId: string }
  | { kind: "checkpoint"; moduleId: string }

/**
 * `nextTarget`'s answer: `built: false` marks a lesson or checkpoint the
 * course does not hold yet, whose build status shows instead (v1.2 D29).
 */
export type NextTarget = Target & { built?: false }

/** Whether the course holds the target's lesson or checkpoint (D29). */
export function isBuilt(cp: CourseProgress, target: Target): boolean {
  return target.kind === "lesson"
    ? cp.builtLessons.has(target.lessonId)
    : cp.builtCheckpoints.has(target.moduleId)
}

// --- Lessons ----------------------------------------------------------------

/**
 * *Completed* if `completed_at` is set; else *Skipped* if `skipped`; else
 * *In progress* if a row exists; else *Not started* (§7.3).
 */
export function lessonStatus(
  row: Pick<LessonProgress, "completedAt" | "skipped"> | undefined
): LessonStatus {
  if (!row) return "not_started"
  if (row.completedAt !== null) return "completed"
  return row.skipped ? "skipped" : "in_progress"
}

/** Every lesson id in syllabus order. */
export function syllabusLessons(course: Course): string[] {
  return course.modules.flatMap((m) => m.lessons)
}

/** "Lesson N": the 1-based position across the whole course (§7.6). */
export function lessonNumber(course: Course, lessonId: string): number {
  const i = syllabusLessons(course).indexOf(lessonId)
  if (i < 0) throw new Error(`Lesson ${lessonId} is not in ${course.id}`)
  return i + 1
}

/** "Checkpoint N": its module's 1-based position (§7.6). */
export function checkpointNumber(course: Course, moduleId: string): number {
  const i = course.modules.findIndex((m) => m.id === moduleId)
  if (i < 0) throw new Error(`Module ${moduleId} is not in ${course.id}`)
  return i + 1
}

export function moduleById(course: Course, moduleId: string): Module {
  const m = course.modules.find((m) => m.id === moduleId)
  if (!m) throw new Error(`Module ${moduleId} is not in ${course.id}`)
  return m
}

export function moduleOfLesson(course: Course, lessonId: string): Module {
  const m = course.modules.find((m) => m.lessons.includes(lessonId))
  if (!m) throw new Error(`Lesson ${lessonId} is not in ${course.id}`)
  return m
}

export function statusOf(cp: CourseProgress, lessonId: string): LessonStatus {
  return lessonStatus(cp.lessons.get(lessonId))
}

/** "k of n completed" counts (WF-A1, WF-C1). */
export function completedCount(cp: CourseProgress): {
  completed: number
  total: number
} {
  const ids = syllabusLessons(cp.course)
  return {
    completed: ids.filter((id) => statusOf(cp, id) === "completed").length,
    total: ids.length,
  }
}

/** Lessons skipped during `sessionId`: `skipped` and last touched there. */
export function skippedInSession(
  cp: CourseProgress,
  sessionId: string
): Set<string> {
  const ids = new Set<string>()
  for (const [id, row] of cp.lessons) {
    if (lessonStatus(row) === "skipped" && row.lastSessionId === sessionId) {
      ids.add(id)
    }
  }
  return ids
}

// --- Checkpoints ------------------------------------------------------------

/**
 * *Locked* until every lesson of the module is *Completed*, then *Open*;
 * *Done* once every checkpoint exercise has a non-retry attempt (§7.6). An
 * unbuilt checkpoint has no exercises yet and is never *Done* (v1.2 D29).
 */
export function checkpointStatus(
  cp: CourseProgress,
  moduleId: string
): CheckpointStatus {
  const m = moduleById(cp.course, moduleId)
  if (m.lessons.some((id) => statusOf(cp, id) !== "completed")) return "locked"
  if (!cp.builtCheckpoints.has(moduleId)) return "open"
  return m.checkpoint.every((id) => cp.checkpointAnswered.has(id))
    ? "done"
    : "open"
}

/** Lessons of the module that are not yet *Completed*, in syllabus order. */
export function unfinishedLessons(cp: CourseProgress, moduleId: string) {
  return moduleById(cp.course, moduleId).lessons.filter(
    (id) => statusOf(cp, id) !== "completed"
  )
}

/** The first *Open* checkpoint, built or not when `built` is null. */
export function firstOpenCheckpoint(
  cp: CourseProgress,
  built: boolean | null = true
): Module | null {
  return (
    cp.course.modules.find(
      (m) =>
        checkpointStatus(cp, m.id) === "open" &&
        (built === null || cp.builtCheckpoints.has(m.id) === built)
    ) ?? null
  )
}

/**
 * The checkpoint queue a session gets when the checkpoint becomes its target:
 * the authored order minus the exercises already answered (§7.6).
 */
export function checkpointQueue(
  module: Pick<Module, "checkpoint">,
  answered: ReadonlySet<string>
): string[] {
  return module.checkpoint.filter((id) => !answered.has(id))
}

/** A checkpoint answer, as the score needs it. */
export interface CheckpointAttempt {
  exerciseId: string
  correct: boolean | null
  selfMark: SelfMark | null
  isRetry: boolean
  answeredAt: number
}

/**
 * The checkpoint score (WF-G2: "7 of 10 right"): first attempts that were
 * correct, counting a short answer as right when self-marked `full`, over the
 * number of exercises. Retries never count, nor do `unscored` (unresolved,
 * FR-017) exercises.
 */
export function checkpointScore(
  module: Pick<Module, "checkpoint">,
  attempts: readonly CheckpointAttempt[],
  unscored: ReadonlySet<string> = new Set()
): { right: number; total: number } {
  const scored = module.checkpoint.filter((id) => !unscored.has(id))
  const first = new Map<string, CheckpointAttempt>()
  for (const a of attempts) {
    if (a.isRetry || !scored.includes(a.exerciseId)) continue
    const seen = first.get(a.exerciseId)
    if (!seen || a.answeredAt < seen.answeredAt) first.set(a.exerciseId, a)
  }
  let right = 0
  for (const a of first.values()) {
    if (a.correct === true || a.selfMark === "full") right++
  }
  return { right, total: scored.length }
}

// --- Courses ----------------------------------------------------------------

/**
 * *Complete* when every lesson is *Completed* and every checkpoint *Done*;
 * *In progress* when any lesson has a row; *Ready* otherwise (§7.6).
 */
export function courseStatus(cp: CourseProgress): CourseStatus {
  const lessons = syllabusLessons(cp.course)
  if (
    lessons.every((id) => statusOf(cp, id) === "completed") &&
    cp.course.modules.every((m) => checkpointStatus(cp, m.id) === "done")
  ) {
    return "complete"
  }
  return lessons.some((id) => cp.lessons.has(id)) ? "in_progress" : "ready"
}

/**
 * A course's last-used time: the later of its latest
 * `lesson_progress.updated_at` and the `started_at` of its latest session
 * (§7.6). Null when neither exists.
 */
export function lastUsedAt(
  lessons: Iterable<Pick<LessonProgress, "updatedAt">>,
  sessionStartedAts: Iterable<number>
): number | null {
  let latest: number | null = null
  for (const r of lessons) latest = Math.max(latest ?? r.updatedAt, r.updatedAt)
  for (const t of sessionStartedAts) latest = Math.max(latest ?? t, t)
  return latest
}

export interface NextTargetOptions {
  /** Lessons skipped during the current session, never re-targeted (§7.6). */
  exclude?: ReadonlySet<string>
  /** `full_lesson` takes the next lesson by the same rule (R9). */
  lessonsOnly?: boolean
}

/**
 * A course's next target (§7.6, spec F8): its first *Open* checkpoint; else
 * the first lesson that is *Not started* or *In progress*; else the first
 * *Skipped* lesson; else none.
 *
 * An unbuilt lesson is returned in its place with `built: false`, never
 * passed over. An unbuilt *Open* checkpoint makes way for the lessons after
 * it, and is returned with `built: false` only when nothing else is left
 * (v1.2 D29).
 */
export function nextTarget(
  cp: CourseProgress,
  opts: NextTargetOptions = {}
): NextTarget | null {
  if (!opts.lessonsOnly) {
    const m = firstOpenCheckpoint(cp)
    if (m) return { kind: "checkpoint", moduleId: m.id }
  }
  const lessons = syllabusLessons(cp.course).filter(
    (id) => !opts.exclude?.has(id)
  )
  const lesson = (lessonId: string): NextTarget =>
    cp.builtLessons.has(lessonId)
      ? { kind: "lesson", lessonId }
      : { kind: "lesson", lessonId, built: false }
  const active = lessons.find((id) => {
    const s = statusOf(cp, id)
    return s === "not_started" || s === "in_progress"
  })
  if (active) return lesson(active)
  const skipped = lessons.find((id) => statusOf(cp, id) === "skipped")
  if (skipped) return lesson(skipped)
  const unbuilt = opts.lessonsOnly ? null : firstOpenCheckpoint(cp, false)
  return unbuilt
    ? { kind: "checkpoint", moduleId: unbuilt.id, built: false }
    : null
}

// --- Requests ---------------------------------------------------------------

/**
 * The *Not built* reason for a *Done* build whose course is not in the
 * catalog. The course may be gone after a restore, or present but left out
 * (`builtCatalogEntries` logs why), so the reason claims neither.
 */
export const COURSE_MISSING =
  "Its course can't be opened on this server. The server log says why."

/** A request as its status needs it. */
export interface RequestRef {
  id: string
}

/** A build as its request's status needs it. */
export interface RequestBuild {
  /** The build's id, so a row can open its build page (WF-C1). */
  id?: string
  /** Submission order, for the queue (FR-008). */
  seq?: number
  /** Only an in-app build has a build page (WF-C1). */
  origin?: BuildOrigin
  requestId: string
  state: BuildState
  notBuiltReason: string | null
  finishedAt: number | null
  /** What a failure sentence needs (v1.6 FR-010); absent when unknown. */
  targetKind?: TargetKind
  /** The step the build stopped at. */
  stage?: BuildStage
  /** The tries the failed step took. */
  failedAttempts?: number | null
}

/** A course build's failed step, for its sentence (v1.6 FR-010). */
export interface CourseFailure {
  stage: BuildStage
  /** Key questions failed short of its tries: the model declined it. */
  declined: boolean
  /** Edit and Rebuild from a step are offered on its page. */
  offered: boolean
}

export type RequestStatusInfo =
  | { status: "published" }
  | { status: "building"; build: ActiveBuildState }
  | { status: "not_built"; reason: string; failure?: CourseFailure }
  | { status: "not_started" }

/**
 * A failed course build's step. Edit and Rebuild are offered on the page of
 * an app outline build; the one shown is the request's latest outcome, so no
 * later build replaced it, and the request is not published.
 */
function courseFailure(b: RequestBuild): CourseFailure | undefined {
  if (!b.stage || b.failedAttempts == null) return undefined
  return {
    stage: b.stage,
    declined:
      b.stage === "key_questions" && b.failedAttempts < MAX_GATE_ATTEMPTS,
    offered: b.origin === "app" && b.targetKind === "outline",
  }
}

/**
 * A request's status (§7.9, spec FR-009, FR-010, FR-022):
 *
 * 1. *Published* if a manifest entry in either catalog root has its
 *    `requestId`.
 * 2. *Building*, with the build's status, while it has an active build.
 * 3. *Not built*, with the reason of its latest outcome, whichever is later:
 *    a build that ended *Not built*, or a build that is *Done* but whose
 *    course is not in the catalog (gone after a restore, or left out as
 *    unusable), which gives `COURSE_MISSING`. So such a request stays
 *    visible, and a later outcome still shows.
 *    Cancelled builds never count, so cancelling a start-over restores the
 *    previous *Not built* reason.
 * 4. *Not started* otherwise, which covers v1's *Requested*.
 */
export function requestStatus(
  request: RequestRef,
  published: readonly Pick<PublishedEntry, "requestId">[],
  builds: readonly RequestBuild[] = []
): RequestStatusInfo {
  if (published.some((p) => p.requestId === request.id)) {
    return { status: "published" }
  }
  const own = builds.filter((b) => b.requestId === request.id)
  const active = own.find((b) => isActiveBuildState(b.state))
  if (active)
    return { status: "building", build: active.state as ActiveBuildState }

  let latest: { at: number; reason: string; failure?: CourseFailure } | null =
    null
  const consider = (at: number, reason: string, failure?: CourseFailure) => {
    if (!latest || at >= latest.at) latest = { at, reason, failure }
  }
  for (const b of own) {
    if (b.state === "not_built" && b.notBuiltReason !== null)
      consider(b.finishedAt ?? 0, b.notBuiltReason, courseFailure(b))
    // Done, but its course is not in the catalog, or step 1 would have
    // returned.
    if (b.state === "done") consider(b.finishedAt ?? 0, COURSE_MISSING)
  }
  if (latest) {
    const { reason, failure } = latest as {
      reason: string
      failure?: CourseFailure
    }
    return { status: "not_built", reason, failure }
  }

  return { status: "not_started" }
}

// ---------------------------------------------------------------------------
// Build status of lessons and checkpoints (v1.2 FR-011, D17)

export type PartBuild = {
  id: string
  seq: number
  courseId: string | null
  targetKind: TargetKind
  targetId: string | null
  state: BuildState
  notBuiltReason: string | null
  stage?: BuildStage
}

export type PartStatus =
  | { status: "built" }
  | { status: "planned" }
  | { status: ActiveBuildState; buildId: string }
  | {
      status: "not_built"
      buildId: string
      reason: string
      /** The step that failed, for its sentence (v1.6 FR-010). */
      stage?: BuildStage
    }

/**
 * A lesson (by id) or checkpoint (by module id): *built* when its course holds
 * it, else as its newest build that is not cancelled left it, else *Planned*.
 * A course built whole holds every part.
 */
export function partStatus(
  course: {
    id: string
    lessonsById: { has(id: string): boolean }
    checkpoints: { has(id: string): boolean }
  },
  kind: PartKind,
  targetId: string,
  builds: readonly PartBuild[]
): PartStatus {
  const parts = kind === "lesson" ? course.lessonsById : course.checkpoints
  if (parts.has(targetId)) return { status: "built" }
  let latest: PartBuild | null = null
  for (const b of builds)
    if (
      b.courseId === course.id &&
      b.targetKind === kind &&
      b.targetId === targetId &&
      b.state !== "cancelled" &&
      (!latest || b.seq > latest.seq)
    )
      latest = b
  // *Done* but not listed: a restore dropped the publication.
  if (!latest || latest.state === "done") return { status: "planned" }
  return latest.state === "not_built"
    ? {
        status: "not_built",
        buildId: latest.id,
        reason: latest.notBuiltReason!,
        stage: latest.stage,
      }
    : { status: latest.state as ActiveBuildState, buildId: latest.id }
}

/** A target's build status in a course with progress (D17, D31). */
export function targetStatus(
  cp: CourseProgress,
  target: Target,
  builds: readonly PartBuild[]
): PartStatus {
  const course = {
    id: cp.course.id,
    lessonsById: cp.builtLessons,
    checkpoints: cp.builtCheckpoints,
  }
  return target.kind === "lesson"
    ? partStatus(course, "lesson", target.lessonId, builds)
    : partStatus(course, "checkpoint", target.moduleId, builds)
}
