import "server-only"

import { existsSync } from "node:fs"
import { join } from "node:path"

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
import { workspacesDir } from "@/lib/builds/app"
import { editSeen } from "@/lib/builds/edit"
import type { EditOffer, EditSeen } from "@/lib/builds/edit-offer"
import { editOffer } from "@/lib/builds/edit-offer"
import { rebuildOffered } from "@/lib/builds/requests"
import { now } from "@/lib/clock"
import { catalogPublished, catalogRoots, getCourse } from "@/lib/content/load"
import { getDb } from "@/lib/db/client"
import { build } from "@/lib/db/schema"
import { plural } from "@/lib/engine/labels"
import { partStatus } from "@/lib/engine/status"

import { readBuildBlock } from "./chatgpt"

/** The build page (spec FR-015, FR-016; WF-D1–D4). */
export interface BuildPageView {
  detail: BuildDetail
  /** ⋯ offers **Rebuild from a step…** (v1.4 D60). */
  canRebuild: boolean
  /**
   * The build's files are still there, so a rebuild can keep its passed
   * steps; otherwise it can start only from Key questions (D61).
   */
  rebuildKeepsFiles: boolean
  /** The connection's state now, for the alert's recovery action. */
  connection: ConnectionState
  /**
   * For a build paused on a different account: who started it and whose
   * plan Continue uses (WF-D3). Null otherwise. Shown on the page only,
   * never in the activity log (FR-015).
   */
  accounts: { startedOn: string | null; activeOn: string | null } | null
  /**
   * The *Not built* build that cancelling this one goes back to: through
   * `start_over_of`, past builds that ended cancelled (v1.4 D64). Null when
   * the request goes back to *Not started*.
   */
  returnsTo: string | null
  /** The rebuild that replaced this paused build, if one did (v1.4 D64). */
  rebuiltAs: string | null
  /**
   * For a *Not built* build: the request's later in-app build (a start-over
   * from another tab, say), which the page points to instead. Null otherwise.
   */
  laterBuild: string | null
  /**
   * **Edit request…** (v1.5 B1): what its dialog is opened on and its button,
   * or null when ⋯ does not offer it here: this build is not the request's
   * latest outline build (D43), or the table offers no edit for its state.
   */
  edit: { seen: EditSeen; offer: EditOffer } | null
  /** The published course, once *Done* (WF-D4). */
  course: { id: string; title: string; meta: string } | null
  /**
   * A lesson or checkpoint build's target (v1.2 D47, D48): its course, its
   * short name ("Lesson 3"), whether **Try again** is offered (this build is
   * the target's latest outcome, _Not built_, and ChatGPT can build now), and
   * the build that tried it again since, if one did. Null for a course build.
   */
  part: {
    courseId: string
    kind: "lesson" | "checkpoint"
    id: string
    label: string
    canTryAgain: boolean
    retriedAs: string | null
  } | null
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

  // As `rebuildFromStep` decides it, short of the connection (D60).
  const roots = catalogRoots()
  const published = catalogPublished(roots)
  const canRebuild = rebuildOffered(db, buildId, published)

  // Only on the build the edit is about, never on one a later build
  // replaced (plan: Save and rebuild; D51).
  let edit: BuildPageView["edit"] = null
  if (row && !detail.part) {
    const seen = editSeen(db, row.requestId)
    const offer =
      seen.buildId === buildId
        ? editOffer(
            seen,
            published.some((p) => p.requestId === row.requestId)
          )
        : null
    if (offer) edit = { seen, offer }
  }

  const part =
    detail.part && detail.courseId
      ? partView(db, buildId, detail.courseId, detail.part, detail.request)
      : null

  // A part build's later builds are its target's, in `part` (D48).
  const later =
    detail.state === "not_built" && row && !part
      ? (db
          .select({ id: build.id })
          .from(build)
          .where(
            and(
              eq(build.requestId, row.requestId),
              ne(build.state, "cancelled"),
              gt(build.seq, row.seq)
            )
          )
          .orderBy(desc(build.seq))
          .get() ?? null)
      : null
  const laterBuild = later?.id ?? null

  return {
    detail,
    canRebuild,
    rebuildKeepsFiles: canRebuild && existsSync(join(workspacesDir(), buildId)),
    laterBuild,
    connection: status.state,
    accounts,
    returnsTo: returnsTo(db, row?.startOverOf ?? null),
    rebuiltAs:
      detail.state === "cancelled"
        ? (db
            .select({ id: build.id })
            .from(build)
            .where(eq(build.startOverOf, buildId))
            .orderBy(desc(build.seq))
            .get()?.id ?? null)
        : null,
    edit,
    course,
    part,
  }
}

/**
 * Follows `start_over_of` past cancelled builds to the first that ended
 * *Not built* (v1.4 D64): a rebuild of a build the learner paused ended that
 * build as cancelled, and cancelling the rebuild goes back further.
 */
function returnsTo(
  db: ReturnType<typeof getDb>,
  from: string | null
): string | null {
  const seen = new Set<string>()
  let id = from
  while (id && !seen.has(id)) {
    seen.add(id)
    const b = db
      .select({ state: build.state, startOverOf: build.startOverOf })
      .from(build)
      .where(eq(build.id, id))
      .get()
    if (!b) return null
    if (b.state === "not_built") return id
    if (b.state !== "cancelled") return null
    id = b.startOverOf
  }
  return null
}

/** What a lesson or checkpoint build's page offers (v1.2 D47, D48). */
function partView(
  db: ReturnType<typeof getDb>,
  buildId: string,
  courseId: string,
  target: { kind: "lesson" | "checkpoint"; id: string },
  name: string
): NonNullable<BuildPageView["part"]> {
  const builds = db
    .select({
      id: build.id,
      seq: build.seq,
      courseId: build.courseId,
      targetKind: build.targetKind,
      targetId: build.targetId,
      state: build.state,
      notBuiltReason: build.notBuiltReason,
      stage: build.stage,
    })
    .from(build)
    .where(
      and(
        eq(build.courseId, courseId),
        eq(build.targetKind, target.kind),
        eq(build.targetId, target.id)
      )
    )
    .all()
  const self = builds.find((b) => b.id === buildId)
  const retried = builds
    .filter((b) => self && b.seq > self.seq && b.state !== "cancelled")
    .sort((a, b) => b.seq - a.seq)[0]
  const loaded = getCourse(courseId)
  const status = loaded
    ? partStatus(loaded, target.kind, target.id, builds)
    : null
  return {
    courseId,
    ...target,
    // "Lesson 3: Why leap years exist" → "Lesson 3".
    label: /^(Lesson|Checkpoint) \d+/.exec(name)?.[0] ?? name,
    canTryAgain:
      status?.status === "not_built" &&
      status.buildId === buildId &&
      readBuildBlock() === null,
    retriedAs: retried?.id ?? null,
  }
}

/** The shell's first picture of active builds; the stream keeps it fresh. */
export async function getActiveBuilds(): Promise<BuildSummary[]> {
  await requireLearner()
  return activeBuilds(getDb(), now())
}
