import "server-only"

import { requireLearner } from "@/lib/auth/learner"
import { catalogPublished, readNotBuilt } from "@/lib/content/load"
import { getDb } from "@/lib/db/client"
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
 * *Not started* requests, oldest first, for `GET /api/pipeline/requests`
 * (§11.1): neither published in either catalog root nor *Not built*, and
 * without an active app build (spec FR-022).
 */
export async function listOpenRequests(): Promise<OpenRequest[]> {
  await requireLearner()
  const published = catalogPublished()
  const notBuilt = readNotBuilt()
  const db = getDb()
  const { requests, builds } = db.transaction((tx) => ({
    requests: readRequests(tx),
    builds: readRequestBuilds(tx),
  }))
  return requests
    .filter(
      (r) =>
        requestStatus(r, published, notBuilt, builds).status === "not_started"
    )
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((r) => ({
      id: r.id,
      text: r.text,
      createdAt: new Date(r.createdAt).toISOString(),
    }))
}
