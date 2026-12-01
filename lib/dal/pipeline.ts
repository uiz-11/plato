import "server-only"

import { eq, inArray } from "drizzle-orm"

import { requireLearner } from "@/lib/auth/learner"
import { now } from "@/lib/clock"
import { catalogPublished, readNotBuilt } from "@/lib/content/load"
import { getDb } from "@/lib/db/client"
import { courseRequest } from "@/lib/db/schema"
import { requestStatus } from "@/lib/engine/status"

import { readRequestBuilds, readRequests } from "./load"

/** One request as the offline pipeline sees it (§11.1). */
export interface OpenRequest {
  id: string
  text: string
  /** ISO 8601, UTC. */
  createdAt: string
}

/**
 * *Not started* requests, oldest first (§11.1): neither published in either
 * catalog root nor *Not built*, and without an active app build. Read-only,
 * for `GET /api/pipeline/requests`.
 */
export async function listOpenRequests(): Promise<OpenRequest[]> {
  await requireLearner()
  return openRequests(false)
}

/**
 * The same requests, each reserved for the operator, for `POST
 * /api/pipeline/requests`, which `requests:export` calls. The app cannot build
 * a reserved request until the operator publishes it, marks it *Not built*,
 * or releases it (spec FR-022). A repeat export returns and keeps the same
 * reservations. Reading and reserving share one transaction, and the database
 * refuses a reservation on a request with an active app build, so a racing
 * app build and export cannot both claim a request (SC-005).
 */
export async function reserveOpenRequests(): Promise<OpenRequest[]> {
  await requireLearner()
  return openRequests(true)
}

export type ClaimResult =
  | { ok: true; request: OpenRequest }
  /** No such request. */
  | { ok: false; reason: "not_found" }
  /** The app has a queued, running or paused build of it (FR-022). */
  | { ok: false; reason: "app_build" }
  /** It is published or *Not built*: nothing is left to build. */
  | { ok: false; reason: "closed" }

/**
 * Reserves one request for the operator CLI (`course:build`; spec FR-021,
 * FR-022), under the same rule and transaction as export: only a *Not
 * started* request, never one with an active app build. A request the
 * operator already holds keeps its reservation.
 */
export async function claimRequest(id: string): Promise<ClaimResult> {
  await requireLearner()
  const published = catalogPublished()
  const notBuilt = readNotBuilt()
  try {
    return getDb().transaction((tx): ClaimResult => {
      const row = readRequests(tx).find((r) => r.id === id)
      if (!row) return { ok: false, reason: "not_found" }
      const s = requestStatus(row, published, notBuilt, readRequestBuilds(tx))
      if (s.status === "building") return { ok: false, reason: "app_build" }
      if (s.status !== "not_started") return { ok: false, reason: "closed" }
      if (row.operatorReservedAt === null)
        tx.update(courseRequest)
          .set({ operatorReservedAt: now() })
          .where(eq(courseRequest.id, id))
          .run()
      return { ok: true, request: toOpen(row) }
    })
  } catch (error) {
    // An app build committed first (SC-005).
    if (
      error instanceof Error &&
      error.message.includes("request_has_app_build")
    )
      return { ok: false, reason: "app_build" }
    throw error
  }
}

/**
 * Returns a reserved request to the app (spec FR-022). The CLI stops its own
 * work on the request first. Releasing an unreserved request changes nothing.
 */
export async function releaseRequest(
  id: string
): Promise<{ ok: true } | { ok: false; reason: "not_found" }> {
  await requireLearner()
  const { changes } = getDb()
    .update(courseRequest)
    .set({ operatorReservedAt: null })
    .where(eq(courseRequest.id, id))
    .run()
  // SQLite counts a matched row even when the value does not change.
  return changes ? { ok: true } : { ok: false, reason: "not_found" }
}

function toOpen(r: {
  id: string
  text: string
  createdAt: number
}): OpenRequest {
  return {
    id: r.id,
    text: r.text,
    createdAt: new Date(r.createdAt).toISOString(),
  }
}

function openRequests(reserve: boolean): OpenRequest[] {
  const published = catalogPublished()
  const notBuilt = readNotBuilt()
  const open = getDb().transaction((tx) => {
    const builds = readRequestBuilds(tx)
    const rows = readRequests(tx).filter(
      (r) =>
        requestStatus(r, published, notBuilt, builds).status === "not_started"
    )
    const unreserved = rows
      .filter((r) => r.operatorReservedAt === null)
      .map((r) => r.id)
    if (reserve && unreserved.length)
      tx.update(courseRequest)
        .set({ operatorReservedAt: now() })
        .where(inArray(courseRequest.id, unreserved))
        .run()
    return rows
  })
  return open
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map(toOpen)
}
