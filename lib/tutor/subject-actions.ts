// What Today's blocks and the subject's bar can do (v2 plan: Today, the
// subject and Settings; decisions D84, D85). Each reads the block again, so
// a page that shows an old one cannot start the wrong thing.

import { and, eq, isNull } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { lesson } from "@/lib/db/schema"

import { start } from "./actions"
import { retryAfter, retryPrepare } from "./after"
import type { CallDeps } from "./call"
import { openNextLesson } from "./meeting"
import { subjectBlock } from "./today"

export interface SubjectAnswer {
  status: number
  body: { error?: string; lessonId?: string; started?: boolean }
}

/**
 * Runs the stopped job again (D84): the note when it is left and stopped,
 * else the preparing. Only the learner's press of Try again resets the
 * preparation's cap; opening the page does not. Nothing when nothing is
 * stopped, or while the job runs.
 */
function runAgain(
  deps: CallDeps,
  subjectId: string,
  resetCap: boolean
): SubjectAnswer {
  const b = subjectBlock(deps.db, subjectId, deps.now())
  if (!b) return { status: 404, body: { error: "No such subject" } }
  const s = b.stopped
  const started = !s
    ? false
    : s.kind === "note"
      ? retryAfter(deps, s.lessonId)
      : retryPrepare(deps, s.lessonId, resetCap ? { resetCap: true } : {})
  return { status: 200, body: { started } }
}

/** Try again on a block or on the subject's bar (D84). */
export const tryAgain = (deps: CallDeps, subjectId: string) =>
  runAgain(deps, subjectId, true)

/** The subject's page was opened (D84). */
export const opened = (deps: CallDeps, subjectId: string) =>
  runAgain(deps, subjectId, false)

/**
 * Start on a block (D85). On Ready it is T005's `start`, which counts once on
 * two pages. With every point taught it opens the subject's unended lesson,
 * or makes the meeting about what to learn next, in one transaction, so two
 * pages make one. Without ChatGPT nothing starts.
 */
export function startFromBlock(
  deps: CallDeps,
  subjectId: string
): SubjectAnswer {
  if (!deps.connection.activeRegistrationId())
    return { status: 409, body: { error: "Connect ChatGPT first" } }
  const b = subjectBlock(deps.db, subjectId, deps.now())
  if (!b) return { status: 404, body: { error: "No such subject" } }
  // Pressed on a page that still showed Start after another page started it:
  // that page opens the same lesson (D85).
  if (
    (b.row === "talk" || b.row === "usage" || b.row === "waiting") &&
    b.lessonId
  )
    return { status: 200, body: { lessonId: b.lessonId } }
  let lessonId: string
  if (b.row === "ready" && b.lessonId) lessonId = b.lessonId
  else if (b.row === "finished")
    lessonId = deps.db.transaction((tx) => {
      const open = tx
        .select({ id: lesson.id })
        .from(lesson)
        .where(and(eq(lesson.subjectId, subjectId), isNull(lesson.endedAt)))
        .get()
      return (
        open?.id ?? openNextLesson(tx as unknown as Db, subjectId, deps.now())
      )
    })
  else return { status: 409, body: { error: "Nothing to start" } }
  const r = start(deps, lessonId)
  if (r.status !== 200)
    return { status: r.status, body: { error: r.body.error } }
  return { status: 200, body: { lessonId } }
}
