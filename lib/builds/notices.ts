// Shell notices for in-app builds (spec FR-014, SC-004; plan: Live progress
// and notices). A trigger records one whenever a build pauses, publishes or
// ends as *Not built* (migration 0005), so it waits in the database while the
// learner is in the player or away. The shell's event stream claims pending
// notices before it sends them, so two tabs never both show one; the tab
// acknowledges a notice once it is shown, and a stream that closes first
// releases what it claimed for the next visit.

import { and, asc, eq, gt, inArray, isNull, lt, ne, or } from "drizzle-orm"

import { STAGE_LABELS } from "@/lib/builder/machine"
import {
  isPartKind,
  MAX_GATE_ATTEMPTS,
  type BuildStage,
  type PauseReason,
} from "@/lib/builder/types"
import type { Db } from "@/lib/db/client"
import {
  build,
  buildNotice,
  buildStage,
  courseRequest,
  type NoticeKind,
} from "@/lib/db/schema"

import { failureSentence, isDeclined, partLabel } from "./present"
import { catalogPartName, type PartNamer } from "./part-label"

export interface BuildNoticeView {
  id: number
  buildId: string
  kind: NoticeKind
  pauseReason: PauseReason | null
  /** The request, shortened, so the learner knows which build it is. */
  request: string
  /** One line for the toast. */
  message: string
  /** The *Not built* reason, for a failed build. */
  reason: string | null
  courseId: string | null
  stage: BuildStage
  createdAt: number
}

const PAUSED: Record<PauseReason, string> = {
  usage_limit: "paused: the usage limit was reached",
  access_lost: "paused: ChatGPT access is not available",
  not_eligible: "paused: ChatGPT refused usage for this account",
  different_account: "paused: a different ChatGPT account is active",
  interrupted: "paused and needs you to continue",
  // The learner asked for it, so no notice is raised (v1.4 FR-005); kept for the type.
  learner: "paused by you",
}

/** The request text, cut to one short line. */
export function shortRequest(text: string, max = 60): string {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}

function message(
  kind: NoticeKind,
  reason: PauseReason | null,
  stage: BuildStage,
  /** A lesson or checkpoint build's target, named (v1.2 D45). */
  part: string | null
): string {
  switch (kind) {
    case "done":
      return part ? `${part} is ready` : "Your course is ready"
    case "not_built":
      return part ? `${part} couldn't be built` : "Not built"
    case "paused":
      return part
        ? `The build of ${part} ${PAUSED[reason!]} at ${STAGE_LABELS[stage]}`
        : `The build ${PAUSED[reason!]} at ${STAGE_LABELS[stage]}`
  }
}

/**
 * Claims the pending notices for `streamId` and returns them, oldest first.
 * A notice is pending until a tab acknowledges it. One another stream holds
 * is skipped, unless its claim predates `staleBefore` (an earlier process).
 * A *Paused* notice whose build has since left that pause is stale: it is
 * retired instead of shown.
 */
export function claimNotices(
  db: Db,
  streamId: string,
  at: number,
  staleBefore: number,
  name: PartNamer = catalogPartName,
  /** ChatGPT can't build now: **Try again** is not offered (v1.6 FR-010). */
  blocked: () => boolean = () => false
): BuildNoticeView[] {
  return db.transaction((tx) => {
    const rows = tx
      .select({
        id: buildNotice.id,
        buildId: buildNotice.buildId,
        kind: buildNotice.kind,
        pauseReason: buildNotice.pauseReason,
        createdAt: buildNotice.createdAt,
        state: build.state,
        buildReason: build.pauseReason,
        notBuiltReason: build.notBuiltReason,
        origin: build.origin,
        requestId: build.requestId,
        seq: build.seq,
        courseId: build.courseId,
        targetKind: build.targetKind,
        targetId: build.targetId,
        stage: build.stage,
        text: courseRequest.text,
      })
      .from(buildNotice)
      .innerJoin(build, eq(build.id, buildNotice.buildId))
      .innerJoin(courseRequest, eq(courseRequest.id, build.requestId))
      .where(
        and(
          isNull(buildNotice.shownAt),
          or(
            isNull(buildNotice.claimedBy),
            lt(buildNotice.claimedAt, staleBefore)
          )
        )
      )
      .orderBy(asc(buildNotice.id))
      .all()
    const stale = rows.filter(
      (r) =>
        r.kind === "paused" &&
        (r.state !== "paused" || r.buildReason !== r.pauseReason)
    )
    if (stale.length)
      tx.update(buildNotice)
        .set({ shownAt: at })
        .where(
          inArray(
            buildNotice.id,
            stale.map((r) => r.id)
          )
        )
        .run()
    const live = rows.filter((r) => !stale.includes(r))
    if (live.length)
      tx.update(buildNotice)
        .set({ claimedBy: streamId, claimedAt: at })
        .where(
          inArray(
            buildNotice.id,
            live.map((r) => r.id)
          )
        )
        .run()
    return live.map((r) => {
      const part =
        isPartKind(r.targetKind) && r.targetId && r.courseId
          ? name(r.courseId, r.targetKind, r.targetId)
          : null
      return {
        id: r.id,
        buildId: r.buildId,
        kind: r.kind,
        pauseReason: r.pauseReason,
        request: part ?? shortRequest(r.text),
        message: message(r.kind, r.pauseReason, r.stage, part),
        reason:
          r.kind === "not_built" && r.notBuiltReason !== null
            ? failureText(tx, r, part, blocked)
            : null,
        courseId: r.kind === "done" ? r.courseId : null,
        stage: r.stage,
        createdAt: r.createdAt,
      }
    })
  })
}

/**
 * A failed build's reason as one plain sentence (v1.6 FR-010), with its
 * second part when the page of the build offers the action: a course build
 * not replaced by a later one, a lesson or checkpoint that is its target's
 * latest build while ChatGPT can build.
 */
function failureText(
  tx: Pick<Db, "select">,
  r: {
    id: number
    buildId: string
    notBuiltReason: string | null
    origin: string
    requestId: string
    seq: number
    courseId: string | null
    targetKind: string
    targetId: string | null
    stage: BuildStage
  },
  part: string | null,
  blocked: () => boolean
): string {
  const reason = r.notBuiltReason!
  const replaced =
    tx
      .select({ id: build.id })
      .from(build)
      .where(
        and(
          eq(build.requestId, r.requestId),
          ne(build.state, "cancelled"),
          gt(build.seq, r.seq),
          ...(part
            ? [
                eq(build.targetKind, r.targetKind as "lesson"),
                eq(build.targetId, r.targetId!),
              ]
            : [])
        )
      )
      .get() !== undefined
  if (part)
    return failureSentence(reason, {
      kind: "part",
      stage: r.stage,
      part: partLabel(part),
      offered: !replaced && !blocked(),
    })
  const attempts =
    tx
      .select({ attempts: buildStage.attempts })
      .from(buildStage)
      .where(
        and(eq(buildStage.buildId, r.buildId), eq(buildStage.stage, r.stage))
      )
      .get()?.attempts ?? MAX_GATE_ATTEMPTS
  return failureSentence(reason, {
    kind: "course",
    stage: r.stage,
    declined: isDeclined(r.stage, attempts),
    offered: !replaced && r.origin === "app" && r.targetKind === "outline",
  })
}

/** A tab showed these notices: they are never sent again. */
export function acknowledgeNotices(db: Db, ids: number[], at: number): void {
  if (!ids.length) return
  db.update(buildNotice)
    .set({ shownAt: at })
    .where(and(inArray(buildNotice.id, ids), isNull(buildNotice.shownAt)))
    .run()
}

/**
 * The stream closed: what it claimed but no tab acknowledged waits for the
 * next visit to the shell.
 */
export function releaseNotices(db: Db, streamId: string): void {
  db.update(buildNotice)
    .set({ claimedBy: null, claimedAt: null })
    .where(
      and(eq(buildNotice.claimedBy, streamId), isNull(buildNotice.shownAt))
    )
    .run()
}
