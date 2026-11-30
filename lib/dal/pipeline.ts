import "server-only"

import { inArray } from "drizzle-orm"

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
    .map((r) => ({
      id: r.id,
      text: r.text,
      createdAt: new Date(r.createdAt).toISOString(),
    }))
}
