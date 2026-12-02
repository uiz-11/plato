// The in-app build queue (spec FR-008): builds run one at a time in the
// order they were submitted, and a paused build keeps its place and blocks
// the ones behind it.

import { randomUUID } from "node:crypto"

import { and, asc, eq, inArray } from "drizzle-orm"

import { createBuild, type CarriedStages } from "@/lib/builder/store"
import { ACTIVE_BUILD_STATES } from "@/lib/builder/types"
import type { Db } from "@/lib/db/client"
import { build } from "@/lib/db/schema"

/** The operator holds the request (FR-022): the app cannot build it. */
export class RequestReserved extends Error {
  override name = "RequestReserved"
  constructor() {
    super("The operator is building this request")
  }
}

/** The request already has a queued, running or paused build (FR-008). */
export class BuildAlreadyActive extends Error {
  override name = "BuildAlreadyActive"
  constructor() {
    super("This request already has a build")
  }
}

export interface EnqueueOptions {
  requestId: string
  /** The active registration, whose plan the build uses (FR-011). */
  registrationId: string
  /** The failed build this one starts over (FR-010). */
  startOverOf?: string | null
  /** For a start-over: the stages it keeps and where it begins. */
  carry?: CarriedStages | null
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
  try {
    createBuild(
      db,
      {
        id,
        requestId: opts.requestId,
        origin: "app",
        registrationId: opts.registrationId,
        startOverOf: opts.startOverOf ?? null,
      },
      at,
      opts.carry ?? null
    )
  } catch (error) {
    const msg = error instanceof Error ? error.message : ""
    if (msg.includes("request_reserved_by_operator"))
      throw new RequestReserved()
    if (msg.includes("build.request_id")) throw new BuildAlreadyActive()
    throw error
  }
  return id
}

/** The in-app build at the front of the queue, if any. */
export function frontOfQueue(db: Db) {
  return (
    db
      .select()
      .from(build)
      .where(
        and(
          eq(build.origin, "app"),
          inArray(build.state, [...ACTIVE_BUILD_STATES])
        )
      )
      .orderBy(asc(build.seq))
      .get() ?? null
  )
}
