// Deleting a course or a request (v1.4 FR-009; plan "Delete"). There is no
// course table: a course is its files plus its entry in the built manifest,
// and the manifest is the commit point.
//
// 1. Cancel every active build of the request and wait for each run to end.
// 2. Under the publication lock, in one transaction: delete every row Plato
//    keeps for the course and the request, then write the manifest without
//    the course. A failed write rolls the rows back.
// 3. Still under the lock, remove the course's folder, its source store and
//    the builds' workspaces. What fails here is swept at the next start.
//
// Framework-free, so the server actions stay thin and the rules are tested
// against a real database, runner and catalog.

import { rmSync } from "node:fs"
import { join } from "node:path"

import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm"

import { ACTIVE_BUILD_STATES } from "@/lib/builder/types"
import { readPublished, type CatalogRoots } from "@/lib/content/load"
import {
  readBuiltManifest,
  withPublicationLock,
  writeBuiltManifest,
  type CancelResult,
} from "@/lib/builds/publication"
import { removeSources } from "@/lib/builds/sources"
import { forgetDeletedNotes } from "@/lib/dal/note-undo"
import type { Db } from "@/lib/db/client"
import {
  answerNote,
  attempt,
  build,
  conceptSchedule,
  courseRequest,
  draft,
  guessAnswer,
  lessonProgress,
  session,
} from "@/lib/db/schema"
import type { ReviewQueueItem } from "@/lib/engine/session"
import type { SessionPosition } from "@/lib/engine/types"

/**
 * How many times a delete cancels the request's builds again when one was
 * queued or started while it waited for the lock (v1.4 D45).
 */
export const MAX_DELETE_ROUNDS = 3

/** What a delete needs of the build runner. */
export interface DeleteRunner {
  /** Cancels a build and waits until its run has ended (v1.4 D45). */
  cancelAndSettle(buildId: string): Promise<CancelResult>
  /** Removes a build's workspace. */
  dropWorkspace(buildId: string): void
  /** Looks at the queue now. */
  poke(): void
}

export interface DeleteDeps {
  db: Db
  runner: DeleteRunner
  roots: CatalogRoots
  /** The per-course source stores (`course-sources/`, v1.2 D31). */
  sources: string
  /** Milliseconds since the epoch. */
  now: () => number
  log?: Pick<Console, "error">
}

/** What a delete did (v1.4 D46). */
export type DeleteResult =
  | { ok: true }
  /** The operator holds the request (v1.1 FR-022). */
  | { ok: false; reason: "reserved" }
  /** A course the operator published, or a request it built one for. */
  | { ok: false; reason: "operator" }
  /** No such course or request: never there, or deleted already. */
  | { ok: false; reason: "unavailable" }
  /** Nothing was deleted; builds cancelled before stay cancelled. */
  | { ok: false; reason: "failed" }

/** **Delete course…** on an app-built course (FR-008). */
export async function deleteCourse(
  deps: DeleteDeps,
  courseId: string
): Promise<DeleteResult> {
  let entry
  try {
    if (readPublished(deps.roots.deployed).some((e) => e.id === courseId))
      return { ok: false, reason: "operator" }
    entry = readBuiltManifest(deps.roots.built).find((e) => e.id === courseId)
  } catch (error) {
    ;(deps.log ?? console).error(
      `Couldn't read the manifests to delete ${courseId}`,
      error
    )
    return { ok: false, reason: "failed" }
  }
  if (!entry?.requestId) return { ok: false, reason: "unavailable" }
  return remove(deps, entry.requestId)
}

/**
 * **Delete request…** on a request without a course, or on its outline
 * build. A request whose course is published by the app is deleted with it.
 */
export async function deleteRequest(
  deps: DeleteDeps,
  requestId: string
): Promise<DeleteResult> {
  if (!requestRow(deps.db, requestId))
    return { ok: false, reason: "unavailable" }
  return remove(deps, requestId)
}

async function remove(
  deps: DeleteDeps,
  requestId: string
): Promise<DeleteResult> {
  const log = deps.log ?? console
  try {
    const refused = refusal(deps, requestId)
    if (refused) return refused
    for (let round = 0; round < MAX_DELETE_ROUNDS; round++) {
      // (1) Not under the lock: a cancel takes it, and a run ending may too.
      for (const id of activeBuildsOf(deps.db, requestId))
        await deps.runner.cancelAndSettle(id)
      // (2) and (3).
      const result = await withPublicationLock(deps.roots.built, () =>
        deleteLocked(deps, requestId, log)
      )
      if (result !== "busy") return result
    }
    log.error(
      `Couldn't delete request ${requestId}: builds kept starting while it waited`
    )
  } catch (error) {
    log.error(`Couldn't delete request ${requestId}`, error)
  } finally {
    deps.runner.poke()
  }
  return { ok: false, reason: "failed" }
}

function requestRow(db: Db, requestId: string) {
  return db
    .select()
    .from(courseRequest)
    .where(eq(courseRequest.id, requestId))
    .get()
}

/** Why the request cannot be deleted, if it cannot (FR-008). */
function refusal(deps: DeleteDeps, requestId: string): DeleteResult | null {
  if (requestRow(deps.db, requestId)?.operatorReservedAt != null)
    return { ok: false, reason: "reserved" }
  if (readPublished(deps.roots.deployed).some((e) => e.requestId === requestId))
    return { ok: false, reason: "operator" }
  return null
}

function activeBuildsOf(db: Db, requestId: string): string[] {
  return db
    .select({ id: build.id })
    .from(build)
    .where(
      and(
        eq(build.requestId, requestId),
        inArray(build.state, [...ACTIVE_BUILD_STATES])
      )
    )
    .all()
    .map((b) => b.id)
}

function deleteLocked(
  deps: DeleteDeps,
  requestId: string,
  log: Pick<Console, "error">
): DeleteResult | "busy" {
  const { db, roots } = deps
  // Checked again: the lock was not held while the builds were cancelled.
  // The operator's reservation is checked in the transaction below.
  if (readPublished(roots.deployed).some((e) => e.requestId === requestId))
    return { ok: false, reason: "operator" }
  // A rebuild or a queued lesson started meanwhile: cancel it first.
  if (activeBuildsOf(db, requestId).length > 0) return "busy"

  const manifest = readBuiltManifest(roots.built)
  const builds = db
    .select({ id: build.id, courseId: build.courseId })
    .from(build)
    .where(eq(build.requestId, requestId))
    .all()
  const courseIds = new Set([
    ...manifest.filter((e) => e.requestId === requestId).map((e) => e.id),
    ...builds.flatMap((b) => (b.courseId ? [b.courseId] : [])),
  ])
  if (!requestRow(db, requestId) && courseIds.size === 0)
    return { ok: false, reason: "unavailable" }
  const kept = manifest.filter((e) => !courseIds.has(e.id))
  const ids = [...courseIds]
  // A deployed course with the same id is the one the catalog shows, so the
  // learner's rows under that id are its own: they stay.
  const deployed = new Set(readPublished(roots.deployed).map((e) => e.id))
  const learnerIds = new Set(ids.filter((id) => !deployed.has(id)))
  const rowIds = [...learnerIds]

  const reserved = db.transaction((tx) => {
    // In the transaction, which takes the write lock first: the pipeline,
    // another process, may have reserved the request since (plan "Delete").
    const held = tx
      .select({ at: courseRequest.operatorReservedAt })
      .from(courseRequest)
      .where(eq(courseRequest.id, requestId))
      .get()
    if (held?.at != null) return true
    dropFromSessions(tx, learnerIds, deps.now())
    if (rowIds.length > 0) {
      tx.delete(lessonProgress)
        .where(inArray(lessonProgress.courseId, rowIds))
        .run()
      tx.delete(guessAnswer).where(inArray(guessAnswer.courseId, rowIds)).run()
      tx.delete(attempt).where(inArray(attempt.courseId, rowIds)).run()
      tx.delete(conceptSchedule)
        .where(inArray(conceptSchedule.courseId, rowIds))
        .run()
      tx.delete(answerNote).where(inArray(answerNote.courseId, rowIds)).run()
      // Every draft key names its course second: `<kind>:<course>:…`.
      for (const id of rowIds)
        tx.delete(draft)
          .where(
            sql`substr(${draft.key}, instr(${draft.key}, ':') + 1, ${id.length + 1}) = ${`${id}:`}`
          )
          .run()
    }
    // Stages, steps, activity and notices cascade.
    tx.delete(build)
      .where(
        rowIds.length > 0
          ? or(eq(build.requestId, requestId), inArray(build.courseId, rowIds))
          : eq(build.requestId, requestId)
      )
      .run()
    tx.delete(courseRequest).where(eq(courseRequest.id, requestId)).run()
    // The commit point: a failed write rolls every row back.
    if (kept.length !== manifest.length) writeBuiltManifest(roots.built, kept)
    return false
  })
  if (reserved) return { ok: false, reason: "reserved" }
  forgetDeletedNotes(learnerIds)

  // (3) Files. A failure is swept at the next start (`discardUncommitted`,
  // `discardOrphanStores`, the workspace sweep), so the delete stands.
  const tryTo = (what: string, fn: () => void) => {
    try {
      fn()
    } catch (error) {
      log.error(`Couldn't remove ${what} of a deleted course`, error)
    }
  }
  for (const id of ids) {
    tryTo(`the folder of ${id}`, () =>
      rmSync(join(roots.built, "courses", id), { recursive: true, force: true })
    )
    tryTo(`the sources of ${id}`, () => removeSources(deps.sources, id))
  }
  for (const b of builds)
    tryTo(`the workspace of build ${b.id}`, () =>
      deps.runner.dropWorkspace(b.id)
    )
  return { ok: true }
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/**
 * Takes the deleted courses out of every session (v1.4 D47). A session left
 * with nothing of another course is deleted once ended. One on a deleted
 * course is ended, so an open tab's next save is stale and lands on Today;
 * one that only reviewed it keeps the other courses' reviews in order and
 * goes on at the same review, or the next one if that was the course's.
 */
function dropFromSessions(
  tx: Tx,
  courseIds: ReadonlySet<string>,
  at: number
): void {
  if (courseIds.size === 0) return
  const gone = (id: string | null) => id !== null && courseIds.has(id)
  for (const s of tx.select().from(session).all()) {
    const queue = s.reviewQueue as ReviewQueueItem[]
    const keptQueue = queue.filter((i) => !gone(i.courseId))
    const onCourse = gone(s.courseId)
    if (!onCourse && !gone(s.fromCourseId) && keptQueue.length === queue.length)
      continue

    const otherAnswers = tx
      .select({ id: attempt.id })
      .from(attempt)
      .where(
        and(
          eq(attempt.sessionId, s.id),
          notInArray(attempt.courseId, [...courseIds])
        )
      )
      .get()
    const others =
      keptQueue.length > 0 ||
      otherAnswers !== undefined ||
      (s.courseId !== null && !onCourse)
    if (s.endedAt !== null && !others) {
      tx.delete(session).where(eq(session.id, s.id)).run()
      continue
    }

    // Past the kept reviews: nothing of the deleted course stays named.
    const past: SessionPosition = { unit: "reviews", index: keptQueue.length }
    let position: SessionPosition = s.position
    let ends = false
    if (onCourse) {
      position = past
      ends = true
    } else if (position.unit === "reviews") {
      const before = queue
        .slice(0, position.index)
        .filter((i) => !gone(i.courseId)).length
      const current = queue[position.index]
      if (current && gone(current.courseId)) {
        if (before < keptQueue.length)
          position = { unit: "reviews", index: before }
        else {
          position = past
          ends = true
        }
      } else position = { ...position, index: before }
    }
    tx.update(session)
      .set({
        courseId: onCourse ? null : s.courseId,
        fromCourseId: gone(s.fromCourseId) ? null : s.fromCourseId,
        reviewQueue: keptQueue,
        checkpointQueue: onCourse ? null : s.checkpointQueue,
        skipUndo: onCourse ? null : s.skipUndo,
        position,
        endedAt: s.endedAt ?? (ends ? at : null),
      })
      .where(eq(session.id, s.id))
      .run()
  }
}
