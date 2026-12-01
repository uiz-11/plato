import "server-only"

import { and, desc, eq, gt, ne } from "drizzle-orm"

import { requireLearner } from "@/lib/auth/learner"
import { getChatGPT } from "@/lib/chatgpt/app"
import type { ConnectionState } from "@/lib/chatgpt/state"
import {
  activeBuilds,
  buildDetail,
  type BuildDetail,
  type BuildSummary,
} from "@/lib/builds/view"
import { canStartOver } from "@/lib/builds/requests"
import { now } from "@/lib/clock"
import {
  catalogPublished,
  catalogRoots,
  getCourse,
  readNotBuilt,
} from "@/lib/content/load"
import { getDb } from "@/lib/db/client"
import { build } from "@/lib/db/schema"
import { plural } from "@/lib/engine/labels"

/** The build page (spec FR-015, FR-016; WF-D1–D4). */
export interface BuildPageView {
  detail: BuildDetail
  /** Start-over is offered: a gate used all its attempts (FR-010). */
  canStartOver: boolean
  /** The connection's state now, for the alert's recovery action. */
  connection: ConnectionState
  /**
   * For a build paused on a different account: who started it and whose
   * plan Continue uses (WF-D3). Null otherwise. Shown on the page only,
   * never in the activity log (FR-015).
   */
  accounts: { startedOn: string | null; activeOn: string | null } | null
  /** The failed build this one starts over, if it does (FR-010). */
  startOverOf: string | null
  /**
   * For a *Not built* build: the request's later in-app build (a start-over
   * from another tab, say), which the page points to instead. Null otherwise.
   */
  laterBuild: string | null
  /** The published course, once *Done* (WF-D4). */
  course: { id: string; title: string; meta: string } | null
}

/** One in-app build for its page, or null for an unknown build. */
export async function getBuildPage(
  buildId: string
): Promise<BuildPageView | null> {
  await requireLearner()
  const db = getDb()
  const detail = buildDetail(db, buildId, now())
  if (!detail) return null
  const status = getChatGPT().status()

  const row = db
    .select({
      r: build.registrationId,
      requestId: build.requestId,
      startOverOf: build.startOverOf,
      seq: build.seq,
    })
    .from(build)
    .where(eq(build.id, buildId))
    .get()
  let accounts: BuildPageView["accounts"] = null
  if (detail.state === "paused" && detail.pauseReason === "different_account") {
    const registrationId = row?.r
    const label = (id: string | null | undefined) => {
      const r = status.registrations.find((x) => x.id === id)
      return r ? (r.email ?? r.name) : null
    }
    accounts = {
      startedOn: label(registrationId),
      activeOn: label(status.active?.id),
    }
  }

  let course: BuildPageView["course"] = null
  if (detail.state === "done" && detail.courseId) {
    const loaded = getCourse(detail.courseId)
    if (loaded)
      course = {
        id: detail.courseId,
        title: loaded.course.title,
        meta: `${plural(loaded.lessons.length, "lesson")} · ${loaded.lengthLabel}`,
      }
  }

  // startOver refuses a request published since, so don't offer it.
  const roots = catalogRoots()
  const offerStartOver =
    canStartOver(db, buildId, readNotBuilt(roots.deployed)) &&
    !catalogPublished(roots).some((p) => p.requestId === row?.requestId)

  const laterBuild =
    detail.state === "not_built" && row
      ? (db
          .select({ id: build.id })
          .from(build)
          .where(
            and(
              eq(build.requestId, row.requestId),
              eq(build.origin, "app"),
              ne(build.state, "cancelled"),
              gt(build.seq, row.seq)
            )
          )
          .orderBy(desc(build.seq))
          .get()?.id ?? null)
      : null

  return {
    detail,
    canStartOver: offerStartOver,
    laterBuild,
    connection: status.state,
    accounts,
    startOverOf: row?.startOverOf ?? null,
    course,
  }
}

/** The shell's first picture of active builds; the stream keeps it fresh. */
export async function getActiveBuilds(): Promise<BuildSummary[]> {
  await requireLearner()
  return activeBuilds(getDb(), now())
}
