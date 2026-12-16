// What follows a lesson start, a session start and a publication (v1.2
// FR-002, FR-003; decisions D39, D44): the builds Plato queues by itself.
// Each runs inside the caller's transaction, so what it queues commits with
// what caused it, and queues nothing it cannot: a part that is not _Planned_,
// or, but for Lesson 1, a connection that cannot build now.

import { and, desc, eq, inArray } from "drizzle-orm"
import { join } from "node:path"

import type { BuildSnapshot } from "@/lib/builder/machine"
import type { Conn, DoneHook } from "@/lib/builder/store"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { build, lessonProgress } from "@/lib/db/schema"
import {
  moduleOfLesson,
  partStatus,
  syllabusLessons,
  type PartBuild,
} from "@/lib/engine/status"

import { readBuiltManifest } from "./publication"
import { enqueuePartBuild } from "./queue"

type PartKind = "lesson" | "checkpoint"

/** The builds of a course's parts, as `partStatus` reads them. */
function partBuilds(tx: Conn, courseId: string): PartBuild[] {
  return tx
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
        inArray(build.targetKind, ["lesson", "checkpoint"])
      )
    )
    .all()
}

function isPlanned(
  course: LoadedCourse,
  kind: PartKind,
  id: string,
  builds: PartBuild[]
): boolean {
  return partStatus(course, kind, id, builds).status === "planned"
}

/** Queues `kind` `id` if it is _Planned_; true if it did. */
function queueIfPlanned(
  tx: Conn,
  course: LoadedCourse,
  kind: PartKind,
  id: string,
  registrationId: string,
  at: number
): boolean {
  if (!isPlanned(course, kind, id, partBuilds(tx, course.id))) return false
  enqueuePartBuild(tx, { course, kind, targetId: id, registrationId }, at)
  return true
}

/** Whether the learner has started `lessonId` (it has a progress row). */
function started(tx: Conn, courseId: string, lessonId: string): boolean {
  return !!tx
    .select({ id: lessonProgress.lessonId })
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.courseId, courseId),
        eq(lessonProgress.lessonId, lessonId)
      )
    )
    .get()
}

/**
 * Queues the checkpoint of each of `moduleIds` that is ready (D44(b)): its
 * module's last lesson started, every lesson of the module built, and the
 * checkpoint _Planned_ with no newest build the learner cancelled.
 */
export function queueReadyCheckpoints(
  tx: Conn,
  course: LoadedCourse,
  moduleIds: readonly string[],
  registrationId: string,
  at: number
): string[] {
  if (!course.course.lessonOutlines) return []
  const queued: string[] = []
  for (const m of course.course.modules) {
    if (!moduleIds.includes(m.id) || !m.lessons.length) continue
    if (!m.lessons.every((l) => course.lessonsById.has(l))) continue
    if (!started(tx, course.id, m.lessons[m.lessons.length - 1])) continue
    const newest = tx
      .select({ state: build.state })
      .from(build)
      .where(
        and(
          eq(build.courseId, course.id),
          eq(build.targetKind, "checkpoint"),
          eq(build.targetId, m.id)
        )
      )
      .orderBy(desc(build.seq))
      .get()
    if (newest?.state === "cancelled") continue
    if (queueIfPlanned(tx, course, "checkpoint", m.id, registrationId, at))
      queued.push(m.id)
  }
  return queued
}

/**
 * Entering `lessonId` (D44(a)): queues the next lesson in syllabus order if
 * it is _Planned_, then any ready checkpoint of the course.
 */
export function queueOnLessonStart(
  tx: Conn,
  course: LoadedCourse,
  lessonId: string,
  registrationId: string,
  at: number
): void {
  if (!course.course.lessonOutlines) return
  const order = syllabusLessons(course.course)
  const next = order[order.indexOf(lessonId) + 1]
  if (next) queueIfPlanned(tx, course, "lesson", next, registrationId, at)
  queueReadyCheckpoints(
    tx,
    course,
    course.course.modules.map((m) => m.id),
    registrationId,
    at
  )
}

/**
 * The learner enters `lessonId` (D44): the first entry starts the lesson and
 * queues the next one; every entry checks the course's checkpoints. A later
 * entry never queues the next lesson, so one the learner cancelled stays so.
 */
export function queueOnLessonEntry(
  tx: Conn,
  course: LoadedCourse,
  lessonId: string,
  firstEntry: boolean,
  registrationId: string,
  at: number
): void {
  if (firstEntry) {
    queueOnLessonStart(tx, course, lessonId, registrationId, at)
    return
  }
  queueReadyCheckpoints(
    tx,
    course,
    course.course.modules.map((m) => m.id),
    registrationId,
    at
  )
}

/** A built course by id, with its manifest entry, as the catalog loads it. */
function loadBuilt(builtRoot: string, courseId: string): LoadedCourse | null {
  const entry = readBuiltManifest(builtRoot).find((e) => e.id === courseId)
  if (!entry) return null
  return loadCourseDir(
    join(builtRoot, "courses", courseId),
    entry,
    builtRoot,
    "built"
  )
}

/**
 * What follows a publication, in the transaction that ends its build *Done*:
 * an outline queues Lesson 1 whatever the connection (D39); a lesson queues
 * its module's checkpoint if ready and the build's account can build now
 * (D44(b)).
 */
export function followPublication(deps: {
  builtRoot: string
  /** Whether a registration can build now (connected, eligible, no limit). */
  canBuild: (registrationId: string) => boolean
}): DoneHook {
  return (tx: Conn, buildId: string, next: BuildSnapshot, at: number) => {
    if (next.targetKind !== "outline" && next.targetKind !== "lesson") return
    const row = tx
      .select({ origin: build.origin, registrationId: build.registrationId })
      .from(build)
      .where(eq(build.id, buildId))
      .get()
    if (row?.origin !== "app" || !row.registrationId || !next.courseId) return
    const course = loadBuilt(deps.builtRoot, next.courseId)
    if (!course) return
    if (next.targetKind === "outline") {
      const first = syllabusLessons(course.course)[0]
      if (first)
        queueIfPlanned(tx, course, "lesson", first, row.registrationId, at)
      return
    }
    if (!next.targetId || !deps.canBuild(row.registrationId)) return
    queueReadyCheckpoints(
      tx,
      course,
      [moduleOfLesson(course.course, next.targetId).id],
      row.registrationId,
      at
    )
  }
}

/**
 * *Build lesson* or *Build checkpoint* (D44(c)): queues a _Planned_ part,
 * a cancelled one included; a checkpoint only once its module is built.
 * Returns the build's id, or null when there is nothing to queue.
 */
export function queuePartByHand(
  tx: Conn,
  course: LoadedCourse,
  kind: PartKind,
  id: string,
  registrationId: string,
  at: number
): string | null {
  if (!course.course.lessonOutlines) return null
  if (kind === "checkpoint") {
    const m = course.course.modules.find((m) => m.id === id)
    if (!m || !m.lessons.every((l) => course.lessonsById.has(l))) return null
  } else if (!course.outline.some((l) => l.id === id)) return null
  if (!isPlanned(course, kind, id, partBuilds(tx, course.id))) return null
  return enqueuePartBuild(
    tx,
    { course, kind, targetId: id, registrationId },
    at
  )
}

/**
 * *Try again* (FR-006, D47): a new build of one _Not built_ lesson or
 * checkpoint, from Write with no attempts spent. Returns its id, or null when
 * the target is not _Not built_.
 */
export function queueRetry(
  tx: Conn,
  course: LoadedCourse,
  kind: PartKind,
  id: string,
  registrationId: string,
  at: number
): string | null {
  if (!course.course.lessonOutlines) return null
  if (
    partStatus(course, kind, id, partBuilds(tx, course.id)).status !==
    "not_built"
  )
    return null
  return enqueuePartBuild(
    tx,
    { course, kind, targetId: id, registrationId },
    at
  )
}
