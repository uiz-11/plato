// What the shell and the build page show of in-app builds (spec FR-014–
// FR-016), read from persisted state. The event stream sends these on every
// change and in full on every reconnect, so a tab never depends on events it
// missed (plan: Live progress and notices).

import { and, asc, desc, eq, gt, inArray, max, sql } from "drizzle-orm"

import {
  ACTIVE_BUILD_STATES,
  BUILD_STAGES,
  isPartKind,
  type ActivityKind,
  type BuildStage,
  type BuildState,
  type PartKind,
  type PauseReason,
  type StageStatus,
  type StepKind,
  type TargetKind,
} from "@/lib/builder/types"
import type { Db } from "@/lib/db/client"
import {
  build,
  buildActivity,
  buildStage,
  buildStep,
  courseRequest,
} from "@/lib/db/schema"

import { shortRequest } from "./notices"
import { inQueue, notHeldBack, queueRank } from "./queue"
import { catalogPartName, partProgress, type PartNamer } from "./part-label"

/** The stages a lesson or checkpoint build runs (v1.2 D16, D45). */
const PART_STAGES = BUILD_STAGES.slice(BUILD_STAGES.indexOf("write"))

/** A running build with no progress for this long has stalled (FR-015). */
export const STALL_MS = 5 * 60 * 1000

export interface BuildSummary {
  id: string
  requestId: string
  /** The request, shortened to one line; a part build's target (v1.2 D45). */
  request: string
  /** What a lesson or checkpoint build adds; null for a course or outline. */
  part?: { kind: PartKind; id: string } | null
  state: BuildState
  stage: BuildStage
  pauseReason: PauseReason | null
  notBuiltReason: string | null
  courseId: string | null
  /** Thousandths; never decreases within a build (FR-014). */
  progress: number
  /** 1 for the build that runs next or now; null once it ended. */
  queuePosition: number | null
  createdAt: number
  startedAt: number | null
  /** Last forward progress, for "time since progress" (FR-015). */
  progressAt: number | null
  finishedAt: number | null
  /** *Building* with no progress for 5 minutes (FR-015). */
  stalled: boolean
  /** *Building* with the learner's pause requested: *Pausing…* (v1.4 D18). */
  pausing: boolean
}

export interface StageView {
  stage: BuildStage
  status: StageStatus
  attempts: number
  /** What the stage produced, once it passed (FR-015). */
  result: unknown
}

export interface ActivityView {
  id: number
  at: number
  stage: BuildStage | null
  kind: ActivityKind
  message: string
}

export interface BuildDetail extends BuildSummary {
  /** The full request text (FR-015). */
  requestText: string
  stages: StageView[]
  /** Activity after the cursor the caller passed, oldest first. */
  activity: ActivityView[]
  /**
   * The step a *Building* build is running now, the one a pause waits for
   * (v1.4 FR-005); null otherwise.
   */
  runningStep: { kind: StepKind; name: string } | null
}

const summaryColumns = {
  id: build.id,
  requestId: build.requestId,
  text: courseRequest.text,
  state: build.state,
  stage: build.stage,
  pauseReason: build.pauseReason,
  notBuiltReason: build.notBuiltReason,
  courseId: build.courseId,
  targetKind: build.targetKind,
  targetId: build.targetId,
  progress: build.progress,
  pauseRequestedAt: build.pauseRequestedAt,
  seq: build.seq,
  createdAt: build.createdAt,
  startedAt: build.startedAt,
  progressAt: build.progressAt,
  finishedAt: build.finishedAt,
}

interface SummaryRow {
  id: string
  requestId: string
  text: string
  state: BuildState
  stage: BuildStage
  pauseReason: PauseReason | null
  notBuiltReason: string | null
  courseId: string | null
  targetKind: TargetKind
  targetId: string | null
  progress: number
  pauseRequestedAt: number | null
  createdAt: number
  startedAt: number | null
  progressAt: number | null
  finishedAt: number | null
}

/** A lesson or checkpoint build's target, or null for a whole course or outline. */
function partOf(r: SummaryRow): { kind: PartKind; id: string } | null {
  return isPartKind(r.targetKind) && r.targetId && r.courseId
    ? { kind: r.targetKind, id: r.targetId }
    : null
}

function toSummary(
  r: SummaryRow,
  position: number | null,
  at: number,
  name: PartNamer
): BuildSummary {
  const part = partOf(r)
  return {
    id: r.id,
    requestId: r.requestId,
    // A part build is named by its target (v1.2 D45).
    request: part
      ? name(r.courseId!, part.kind, part.id)
      : shortRequest(r.text),
    part,
    state: r.state,
    stage: r.stage,
    pauseReason: r.pauseReason,
    notBuiltReason: r.notBuiltReason,
    courseId: r.courseId,
    progress: part ? partProgress(r.progress) : r.progress,
    queuePosition: position,
    createdAt: r.createdAt,
    startedAt: r.startedAt,
    progressAt: r.progressAt,
    finishedAt: r.finishedAt,
    stalled:
      r.state === "building" &&
      at - (r.progressAt ?? r.startedAt ?? r.createdAt) >= STALL_MS,
    pausing: r.state === "building" && r.pauseRequestedAt !== null,
  }
}

/**
 * Positions in the in-app queue, by build id (FR-008), in the order the
 * runner takes them: the builds it can take now, then the parts an earlier
 * part of their request holds back. A build the learner paused is out of the
 * queue and has none (v1.4 D33).
 */
function queuePositions(db: Db): Map<string, number> {
  const inApp = and(
    eq(build.origin, "app"),
    inArray(build.state, [...ACTIVE_BUILD_STATES]),
    inQueue
  )
  const ready = db
    .select({ id: build.id })
    .from(build)
    .where(and(inApp, notHeldBack(db)))
    .orderBy(...queueRank)
    .all()
  const all = db
    .select({ id: build.id })
    .from(build)
    .where(inApp)
    .orderBy(...queueRank)
    .all()
  const ids = [...new Set([...ready, ...all].map((r) => r.id))]
  return new Map(ids.map((id, i) => [id, i + 1]))
}

/** In-app builds that are *Queued*, *Building* or *Paused*, in queue order. */
export function activeBuilds(
  db: Db,
  at: number,
  name: PartNamer = catalogPartName
): BuildSummary[] {
  const positions = queuePositions(db)
  return (
    db
      .select(summaryColumns)
      .from(build)
      .innerJoin(courseRequest, eq(courseRequest.id, build.requestId))
      .where(
        and(
          eq(build.origin, "app"),
          inArray(build.state, [...ACTIVE_BUILD_STATES])
        )
      )
      .orderBy(...queueRank)
      .all()
      .map((r) => toSummary(r, positions.get(r.id) ?? null, at, name))
      // The runner's order first; builds out of the queue or held back after.
      .sort(
        (x, y) =>
          (x.queuePosition ?? Infinity) - (y.queuePosition ?? Infinity) || 0
      )
  )
}

/**
 * One in-app build for its page, with the activity after `afterActivity`
 * (0 for all of it). Null for an unknown build.
 */
export function buildDetail(
  db: Db,
  buildId: string,
  at: number,
  afterActivity = 0,
  name: PartNamer = catalogPartName
): BuildDetail | null {
  const row = db
    .select(summaryColumns)
    .from(build)
    .innerJoin(courseRequest, eq(courseRequest.id, build.requestId))
    .where(and(eq(build.id, buildId), eq(build.origin, "app")))
    .get()
  if (!row) return null
  const stages = new Map(
    db
      .select()
      .from(buildStage)
      .where(eq(buildStage.buildId, buildId))
      .all()
      .map((s) => [s.stage, s])
  )
  const activity = db
    .select({
      id: buildActivity.id,
      at: buildActivity.at,
      stage: buildActivity.stage,
      kind: buildActivity.kind,
      message: buildActivity.message,
    })
    .from(buildActivity)
    .where(
      and(
        eq(buildActivity.buildId, buildId),
        gt(buildActivity.id, afterActivity)
      )
    )
    .orderBy(asc(buildActivity.id))
    .all()
  // The latest step not yet committed in the current stage attempt. A step
  // that failed stays uncommitted while the build waits to retry, but the
  // pause then lands at once (D31); one of an earlier attempt stays so for
  // good, as the next attempt starts after it, so it is not looked at.
  const running =
    row.state === "building"
      ? (db
          .select({ kind: buildStep.kind, name: buildStep.name })
          .from(buildStep)
          .where(
            and(
              eq(buildStep.buildId, buildId),
              eq(buildStep.status, "running"),
              eq(buildStep.stage, row.stage),
              eq(buildStep.attempt, stages.get(row.stage)?.attempts ?? 0)
            )
          )
          .orderBy(desc(buildStep.seq))
          .get() ?? null)
      : null
  return {
    ...toSummary(row, queuePositions(db).get(buildId) ?? null, at, name),
    requestText: row.text,
    // A part build shows its own stages, from Write (D45).
    stages: (partOf(row) ? PART_STAGES : BUILD_STAGES).map((stage) => {
      const s = stages.get(stage)
      const status = s?.status ?? "waiting"
      return {
        stage,
        status,
        attempts: s?.attempts ?? 0,
        // Results show only after the stage passes (FR-015).
        result: status === "passed" ? (s?.result ?? null) : null,
      }
    }),
    activity,
    runningStep: running,
  }
}

/**
 * A fingerprint of the builds the stream sends. It changes whenever a build,
 * its stages or its activity change, so the stream re-reads only then.
 * Notices are claimed on every poll instead. A stall begins without a write,
 * so the minute is part of it too.
 */
export function buildsVersion(db: Db, at: number): string {
  const b = db
    .select({ n: sql<number>`count(*)`, u: max(build.updatedAt) })
    .from(build)
    .get()
  const s = db
    .select({ u: max(buildStage.updatedAt) })
    .from(buildStage)
    .get()
  const a = db
    .select({ id: max(buildActivity.id) })
    .from(buildActivity)
    .get()
  // A step starts, and may commit, with no activity line; a pause names the
  // one running (v1.4 FR-005). Only a *Building* build's steps are read, so
  // a poll does not grow with the build history.
  const st = db
    .select({
      u: max(buildStep.startedAt),
      n: sql<number>`count(*)`,
      c: sql<number>`count(*) filter (where ${buildStep.status} = 'committed')`,
    })
    .from(buildStep)
    .innerJoin(build, eq(build.id, buildStep.buildId))
    .where(eq(build.state, "building"))
    .get()
  return [
    b?.n,
    b?.u,
    s?.u,
    a?.id,
    st?.u,
    st?.n,
    st?.c,
    Math.floor(at / 60_000),
  ].join("|")
}

/** The most recent in-app builds that ended, newest first. */
export function recentBuilds(
  db: Db,
  at: number,
  limit = 10,
  name: PartNamer = catalogPartName
): BuildSummary[] {
  return db
    .select(summaryColumns)
    .from(build)
    .innerJoin(courseRequest, eq(courseRequest.id, build.requestId))
    .where(
      and(
        eq(build.origin, "app"),
        inArray(build.state, ["done", "not_built", "cancelled"])
      )
    )
    .orderBy(desc(build.finishedAt), desc(build.seq))
    .limit(limit)
    .all()
    .map((r) => toSummary(r, null, at, name))
}
