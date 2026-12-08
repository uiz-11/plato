// The in-app build queue (spec FR-008): builds run one at a time in the
// order they were submitted, and a paused build keeps its place and blocks
// the ones behind it.

import { randomUUID } from "node:crypto"

import { and, asc, eq, inArray } from "drizzle-orm"

import {
  createBuild,
  type CarriedStages,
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

/**
 * The kinds the app runner takes. A build of another kind waits where it is
 * until the app can publish it, without holding back the others (v1.2 D19;
 * T006 adds the rest).
 */
export const RUNNABLE_KINDS: readonly TargetKind[] = ["course"]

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
  db: Db,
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
  db: Db,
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

/** The in-app build at the front of the queue the runner can take, if any. */
export function frontOfQueue(db: Db) {
  return (
    db
      .select()
      .from(build)
      .where(
        and(
          eq(build.origin, "app"),
          inArray(build.state, [...ACTIVE_BUILD_STATES]),
          inArray(build.targetKind, [...RUNNABLE_KINDS])
        )
      )
      .orderBy(asc(build.seq))
      .get() ?? null
  )
}
