// The in-app build queue (spec FR-008; v1.4 plan "The queue"): builds run one
// at a time in `queue_order`. A build Plato paused keeps its place and blocks
// the ones behind it; one the learner paused leaves the queue.

import { randomUUID } from "node:crypto"

import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm"
import { alias } from "drizzle-orm/sqlite-core"

import {
  createBuild,
  type CarriedStages,
  type Conn,
  type NewBuild,
} from "@/lib/builder/store"
import {
  ACTIVE_BUILD_STATES,
  type PartKind,
  type TargetKind,
} from "@/lib/builder/types"
import type { LoadedCourse } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import { build } from "@/lib/db/schema"

/** The operator holds the request (FR-022): the app cannot build it. */
export class RequestReserved extends Error {
  override name = "RequestReserved"
  constructor() {
    super("The operator is building this request")
  }
}

/**
 * The request already has a queued, running or paused build of this target
 * (FR-008; v1.2 FR-004).
 */
export class BuildAlreadyActive extends Error {
  override name = "BuildAlreadyActive"
  constructor() {
    super("This request already has a build")
  }
}

/** The course has no such unbuilt lesson or checkpoint to add (v1.2 D15). */
export class NothingToBuild extends Error {
  override name = "NothingToBuild"
}

/** The kinds the app runner takes: every kind since T006 (v1.2 D19, D38). */
export const RUNNABLE_KINDS: readonly TargetKind[] = [
  "course",
  "outline",
  "lesson",
  "checkpoint",
]

export interface EnqueueOptions {
  requestId: string
  /** The active registration, whose plan the build uses (FR-011). */
  registrationId: string
  /** The failed build this one starts over (FR-010). */
  startOverOf?: string | null
  /** For a start-over: the stages it keeps and where it begins. */
  carry?: CarriedStages | null
  /** A start-over keeps the failed build's kind (v1.2 D18). */
  targetKind?: "course" | "outline"
}

/**
 * Queues an in-app build at the back. The database refuses a request the
 * operator reserved and a second active build, so of two racing claims
 * exactly one commits (SC-005).
 */
export function enqueueBuild(
  db: Db,
  opts: EnqueueOptions,
  at: number,
  id: string = randomUUID()
): string {
  insert(
    db,
    {
      id,
      requestId: opts.requestId,
      origin: "app",
      registrationId: opts.registrationId,
      startOverOf: opts.startOverOf ?? null,
      targetKind: opts.targetKind ?? "course",
    },
    at,
    opts.carry ?? null
  )
  return id
}

export interface EnqueuePartOptions {
  /** The published course the part belongs to. */
  course: LoadedCourse
  kind: PartKind
  /** A lesson id, or the module id of a checkpoint. */
  targetId: string
  registrationId: string
}

/**
 * Queues the build of one lesson or checkpoint at the back. Only an unbuilt
 * part of an outline course can be queued, so a complete course never spends
 * usage on one (v1.2 FR-014, D15).
 */
export function enqueuePartBuild(
  db: Conn,
  { course, kind, targetId, registrationId }: EnqueuePartOptions,
  at: number,
  id: string = randomUUID()
): string {
  const requestId = course.published?.requestId
  const [known, built] =
    kind === "lesson"
      ? [
          course.outline.some((l) => l.id === targetId),
          course.lessonsById.has(targetId),
        ]
      : [
          course.course.modules.some((m) => m.id === targetId),
          course.checkpoints.has(targetId),
        ]
  if (!course.course.lessonOutlines || !requestId || !known || built)
    throw new NothingToBuild(
      `${course.id} has no unbuilt ${kind} "${targetId}"`
    )
  insert(
    db,
    {
      id,
      requestId,
      origin: "app",
      registrationId,
      targetKind: kind,
      targetId,
      courseId: course.id,
    },
    at,
    null
  )
  return id
}

function insert(
  db: Conn,
  b: NewBuild,
  at: number,
  carry: CarriedStages | null
): void {
  try {
    createBuild(db, b, at, carry)
  } catch (error) {
    const msg = error instanceof Error ? error.message : ""
    if (msg.includes("request_reserved_by_operator"))
      throw new RequestReserved()
    if (msg.includes("build.request_id")) throw new BuildAlreadyActive()
    throw error
  }
}

/**
 * Queue order (v1.4 D22): the running build, then one Plato paused, which
 * keeps the front however `queue_order` changes behind it, then the queued
 * ones, all by `queue_order`; builds the learner paused, out of the queue,
 * come last.
 */
export const queueRank = [
  sql`CASE WHEN ${build.state} = 'building' THEN 0
    WHEN ${build.state} = 'paused' AND coalesce(${build.pauseReason}, '') <> 'learner' THEN 1
    WHEN ${build.state} = 'queued' THEN 2 ELSE 3 END`,
  asc(build.queueOrder),
]

/** Not paused by the learner, who took it out of the queue (v1.4 D22). */
export const inQueue = or(
  ne(build.state, "paused"),
  isNull(build.pauseReason),
  ne(build.pauseReason, "learner")
)

/** No earlier active app build of its own request holds it back (v1.4 D22). */
export function notHeldBack(db: Db) {
  const earlier = alias(build, "earlier")
  return notExists(
    db
      .select({ id: earlier.id })
      .from(earlier)
      .where(
        and(
          eq(earlier.requestId, build.requestId),
          eq(earlier.origin, "app"),
          inArray(earlier.state, [...ACTIVE_BUILD_STATES]),
          lt(earlier.seq, build.seq)
        )
      )
  )
}

/**
 * The in-app build at the front of the queue the runner can take, if any
 * (v1.4 D22): the first by `queueRank` that the learner has not paused and
 * that no earlier active app build of its own request holds back. A build
 * Plato paused stays the front and holds every build behind it.
 */
export function frontOfQueue(db: Db) {
  return (
    db
      .select()
      .from(build)
      .where(
        and(
          eq(build.origin, "app"),
          inArray(build.state, [...ACTIVE_BUILD_STATES]),
          inArray(build.targetKind, [...RUNNABLE_KINDS]),
          inQueue,
          notHeldBack(db)
        )
      )
      .orderBy(...queueRank)
      .get() ?? null
  )
}
