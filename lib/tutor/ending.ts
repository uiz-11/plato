// How a lesson ends (v2 plan: How a lesson ends; decisions D93, D95, D96). One
// decider, applied before the page's signals and once a minute by the worker.

import { and, eq, isNull } from "drizzle-orm"

import { entry, lesson, turn } from "@/lib/db/schema"

import { kickAfter } from "./after"
import { stopCall, type CallDeps } from "./call"
import { wakeLesson } from "./events"
import { AWAY_MS, endLesson } from "./limits"

const wordsOf = (deps: CallDeps, lessonId: string) =>
  deps.db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), eq(entry.who, "learner")))
    .get() !== undefined

/**
 * A lesson or meeting without a word from the learner is not ended: its calls
 * are stopped, its pieces removed, and it can be started again (D95).
 */
export function resetEmpty(deps: CallDeps, lessonId: string): void {
  const { db } = deps
  for (const t of db
    .select({ id: turn.id })
    .from(turn)
    .where(and(eq(turn.lessonId, lessonId), eq(turn.state, "running")))
    .all())
    stopCall(t.id)
  db.transaction((tx) => {
    tx.delete(entry).where(eq(entry.lessonId, lessonId)).run()
    tx.delete(turn).where(eq(turn.lessonId, lessonId)).run()
    tx.update(lesson)
      .set({
        startedAt: null,
        closedAt: null,
        failure: null,
        hereMs: 0,
        lastHereAt: null,
        startEntryId: 0,
      })
      .where(and(eq(lesson.id, lessonId), isNull(lesson.endedAt)))
      .run()
  })
  wakeLesson(lessonId)
}

/** Whether there is anything on a lesson to take away. */
function touched(deps: CallDeps, lessonId: string): boolean {
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l) return false
  return (
    l.startedAt !== null ||
    deps.db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.lessonId, lessonId))
      .get() !== undefined
  )
}

/**
 * The table of the plan, first row that fits (D93). Time only: leaving is
 * `leaveLesson`, and the limit ends a lesson after its last turn.
 */
export function decide(deps: CallDeps, lessonId: string): void {
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  // A chat does not end (v3 D43).
  if (!l || l.endedAt !== null || l.sessionId !== null) return
  const away = l.lastHereAt !== null && deps.now() - l.lastHereAt >= AWAY_MS
  if (!wordsOf(deps, lessonId)) {
    if (away && touched(deps, lessonId)) resetEmpty(deps, lessonId)
    return
  }
  // Still in its meeting: waits, without a time limit.
  if (l.agreedAt === null) return
  // Usage ran out on its last call: waits until a later turn has succeeded.
  if (l.failure === "usage_limit") return
  if (away && endLesson(deps.db, lessonId, deps.now())) kickAfter(deps)
}

/** The learner went to another page of Plato (D96). */
export function leaveLesson(deps: CallDeps, lessonId: string): void {
  decide(deps, lessonId)
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.endedAt !== null || l.sessionId !== null) return
  if (!wordsOf(deps, lessonId)) {
    if (touched(deps, lessonId)) resetEmpty(deps, lessonId)
    return
  }
  // The tutor closed it, and the learner left: it ends at once.
  if (
    l.agreedAt !== null &&
    l.closedAt !== null &&
    endLesson(deps.db, lessonId, deps.now())
  )
    kickAfter(deps)
}

/** The worker's look at every lesson that has not ended. */
export function decideAll(deps: CallDeps): void {
  for (const l of deps.db
    .select({ id: lesson.id })
    .from(lesson)
    .where(isNull(lesson.endedAt))
    .all())
    decide(deps, l.id)
}
