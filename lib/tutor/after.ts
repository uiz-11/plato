// The work after a lesson: the note, the records and the memory (v2 plan: After
// the lesson; decisions D103–D105). One job at a time, found in the tables.

import { and, asc, eq, isNotNull, isNull } from "drizzle-orm"

import { ConnectionUnavailable } from "@/lib/chatgpt/connection"
import { today } from "@/lib/clock"
import { lesson } from "@/lib/db/schema"

import type { CallDeps } from "./call"
import { failureOf } from "./failure"
import {
  AFTER_TOOL,
  AFTER_TOOL_NAME,
  applyAfter,
  buildAfterRequest,
  checkAfter,
} from "./note"
import { wakeLesson } from "./events"

/** After this many runs cut off, the job counts as failed (D104). */
export const MAX_RUNS = 3
/** A timer that comes this much later than it should shows the computer slept (D105). */
const SLEEP_LATE_MS = 60_000
const TICK_MS = 10_000

const g = globalThis as { __platoAfter?: Map<string, Promise<void>> }
const jobs = () => (g.__platoAfter ??= new Map())

/** Resolves when the work after a lesson that this process runs has ended (for tests). */
export async function afterIdle(): Promise<void> {
  while (jobs().size) await Promise.all([...jobs().values()])
}

/** Whether this process is running the work of `lessonId`. */
export function afterRunning(lessonId: string): boolean {
  return jobs().has(lessonId)
}

/** Whether any work after a lesson is running here (an upgrade waits for none, FR-015). */
export function anyAfterRunning(): boolean {
  return jobs().size > 0
}

function nextJob(deps: CallDeps) {
  return deps.db
    .select()
    .from(lesson)
    .where(
      and(
        isNotNull(lesson.endedAt),
        isNull(lesson.noteSavedAt),
        isNull(lesson.afterFailure)
      )
    )
    .orderBy(asc(lesson.endedAt), asc(lesson.id))
    .get()
}

/**
 * Starts the oldest work that is waiting, unless one is running (D104). A job
 * left marked running by a process that is gone is a run cut off.
 */
export function kickAfter(deps: CallDeps): void {
  while (jobs().size === 0) {
    const l = nextJob(deps)
    if (!l) return
    if (l.afterRunningAt !== null && cutOff(deps, l.id)) continue
    deps.db
      .update(lesson)
      .set({ afterRunningAt: deps.now() })
      .where(eq(lesson.id, l.id))
      .run()
    const done = run(deps, l.id)
      .catch((error) => console.error("After the lesson:", error))
      .finally(() => {
        jobs().delete(l.id)
        try {
          kickAfter(deps)
        } catch (error) {
          console.error("After the lesson:", error)
        }
      })
    jobs().set(l.id, done)
    return
  }
}

/** Counts a run cut off. True when that was the last one and the job is failed. */
function cutOff(deps: CallDeps, lessonId: string): boolean {
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()!
  const runs = l.afterRuns + 1
  const failed = runs >= MAX_RUNS
  deps.db
    .update(lesson)
    .set({
      afterRuns: runs,
      afterRunningAt: null,
      ...(failed ? { afterFailure: "could_not_finish" as const } : {}),
    })
    .where(eq(lesson.id, lessonId))
    .run()
  wakeLesson(lessonId)
  return failed
}

/**
 * The learner pressed Try again, or opened the subject (D104): the job starts
 * over, and a reported usage limit is cleared first.
 */
export function retryAfter(deps: CallDeps, lessonId: string): boolean {
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.endedAt === null || l.noteSavedAt !== null) return false
  if (jobs().has(lessonId)) return false
  if (l.afterFailure === null) return false
  deps.db
    .update(lesson)
    .set({ afterRuns: 0, afterFailure: null, afterRunningAt: null })
    .where(eq(lesson.id, lessonId))
    .run()
  const reg = deps.connection.activeRegistrationId()
  if (reg) deps.connection.clearUsageLimit(reg)
  wakeLesson(lessonId)
  kickAfter(deps)
  return true
}

async function run(deps: CallDeps, lessonId: string): Promise<void> {
  const { db } = deps
  const tickMs = deps.afterTickMs ?? TICK_MS
  for (;;) {
    let last = deps.now()
    let slept = false
    const timer = setInterval(() => {
      const at = deps.now()
      if (at - last > tickMs + SLEEP_LATE_MS) slept = true
      last = at
    }, tickMs)
    try {
      const registration = deps.connection.activeRegistrationId()
      if (!registration) throw new ConnectionUnavailable("not_connected")
      const request = buildAfterRequest(db, lessonId, today(deps.now()))
      const done = await deps.connection.respond(registration, {
        ...request,
        tools: [AFTER_TOOL],
        tool_choice: { type: "function", name: AFTER_TOOL_NAME },
        parallel_tool_calls: false,
      })
      const call = done.output.find(
        (o) => o.type === "function_call" && o.name === AFTER_TOOL_NAME
      )
      let args: unknown
      try {
        args = JSON.parse(String(call?.arguments))
      } catch {
        throw new Error("The note call gave no usable result")
      }
      applyAfter(
        db,
        lessonId,
        checkAfter(db, lessonId, args),
        today(deps.now()),
        deps.now()
      )
      wakeLesson(lessonId)
      return
    } catch (error) {
      const kind = failureOf(error)
      if (kind === "could_not_finish" && slept) {
        // The computer slept: a cut-off run, not a failure of the job (D105).
        if (cutOff(deps, lessonId)) return
        db.update(lesson)
          .set({ afterRunningAt: deps.now() })
          .where(eq(lesson.id, lessonId))
          .run()
        continue
      }
      db.update(lesson)
        .set({ afterFailure: kind, afterRunningAt: null })
        .where(eq(lesson.id, lessonId))
        .run()
      wakeLesson(lessonId)
      return
    } finally {
      clearInterval(timer)
    }
  }
}
