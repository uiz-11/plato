// The work after a lesson: the note, the records and the memory, and the
// preparing of a lesson (v2 plan: After the lesson, Preparing; decisions
// D103 to D105, D113 to D116). One job at a time, found in the tables.

import { randomUUID } from "node:crypto"

import { and, asc, desc, eq, isNotNull, isNull, max } from "drizzle-orm"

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
import { pointsToPrepare, prepareBody } from "./prepare"

/** After this many runs cut off, the job counts as failed (D104). */
export const MAX_RUNS = 3
/** A timer that comes this much later than it should shows the computer slept (D105). */
const SLEEP_LATE_MS = 60_000
const TICK_MS = 10_000

/** A running job: its end, and how a delete stops it (v2.3 D3). */
interface Job {
  done: Promise<void>
  abort: AbortController
}

const g = globalThis as { __platoAfter?: Map<string, Job> }
const jobs = () => (g.__platoAfter ??= new Map())

/** Resolves when the work after a lesson that this process runs has ended (for tests). */
export async function afterIdle(): Promise<void> {
  while (jobs().size) await Promise.all([...jobs().values()].map((j) => j.done))
}

/**
 * Stops the job of any lesson in `lessonIds`, for a subject being deleted
 * (v2.3 D3, D5): it ends without writing anything. How many it stopped.
 */
export function abortJobs(lessonIds: ReadonlySet<string>): number {
  let n = 0
  for (const [lessonId, job] of jobs()) {
    if (!lessonIds.has(lessonId)) continue
    job.abort.abort()
    n++
  }
  return n
}

/** Whether this process is running the work of `lessonId`. */
export function afterRunning(lessonId: string): boolean {
  return jobs().has(lessonId)
}

/** Whether any work after a lesson is running here (an upgrade waits for none, FR-015). */
export function anyAfterRunning(): boolean {
  return jobs().size > 0
}

type Kind = "note" | "prepare"

/** The columns of a job's runs, running mark and failure (D115). */
const COLS = {
  note: {
    runs: "afterRuns",
    running: "afterRunningAt",
    failure: "afterFailure",
  },
  prepare: {
    runs: "prepareRuns",
    running: "prepareRunningAt",
    failure: "prepareFailure",
  },
} as const

/**
 * The lessons that are to be made: a subject whose last lesson ended with its
 * note saved, that has a point left and no lesson waiting (D113).
 */
function makeNextLessons(deps: CallDeps): void {
  const { db } = deps
  const last = db
    .select({ subjectId: lesson.subjectId, n: max(lesson.number) })
    .from(lesson)
    .where(isNull(lesson.sessionId))
    .groupBy(lesson.subjectId)
    .all()
  for (const { subjectId, n } of last) {
    if (n === null) continue
    const rows = db
      .select()
      .from(lesson)
      .where(eq(lesson.subjectId, subjectId))
      .orderBy(desc(lesson.number))
      .all()
    if (rows.some((r) => r.endedAt === null)) continue
    if (rows[0].noteSavedAt === null) continue
    const [first] = pointsToPrepare(db, subjectId)
    if (!first) continue
    db.insert(lesson)
      .values({
        id: randomUUID(),
        subjectId,
        number: n + 1,
        title: first.text,
        agreedAt: deps.now(),
        createdAt: deps.now(),
      })
      .run()
  }
}

function nextJob(
  deps: CallDeps
): { kind: Kind; lesson: typeof lesson.$inferSelect } | undefined {
  const note = deps.db
    .select()
    .from(lesson)
    .where(
      and(
        isNull(lesson.sessionId),
        isNotNull(lesson.endedAt),
        isNull(lesson.noteSavedAt),
        isNull(lesson.afterFailure)
      )
    )
    .orderBy(asc(lesson.endedAt), asc(lesson.id))
    .get()
  if (note) return { kind: "note", lesson: note }
  if (deps.prepare === false) return undefined
  makeNextLessons(deps)
  const prepare = deps.db
    .select()
    .from(lesson)
    .where(
      and(
        isNull(lesson.sessionId),
        isNotNull(lesson.agreedAt),
        isNull(lesson.endedAt),
        isNull(lesson.preparedAt),
        isNull(lesson.prepareFailure)
      )
    )
    .orderBy(asc(lesson.createdAt), asc(lesson.id))
    .get()
  return prepare && { kind: "prepare", lesson: prepare }
}

/**
 * Starts the oldest work that is waiting, unless one is running (D104). A job
 * left marked running by a process that is gone is a run cut off.
 */
export function kickAfter(deps: CallDeps): void {
  while (jobs().size === 0) {
    const job = nextJob(deps)
    if (!job) return
    const { kind, lesson: l } = job
    const c = COLS[kind]
    if (l[c.running] !== null && cutOff(deps, l.id, kind)) continue
    deps.db
      .update(lesson)
      .set({ [c.running]: deps.now() })
      .where(eq(lesson.id, l.id))
      .run()
    const abort = new AbortController()
    const done = run(deps, l.id, kind, abort.signal)
      .catch((error) => console.error("After the lesson:", error))
      .finally(() => {
        jobs().delete(l.id)
        try {
          kickAfter(deps)
        } catch (error) {
          console.error("After the lesson:", error)
        }
      })
    jobs().set(l.id, { done, abort })
    return
  }
}

/** Counts a run cut off. True when that was the last one and the job is failed. */
function cutOff(deps: CallDeps, lessonId: string, kind: Kind): boolean {
  const c = COLS[kind]
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  // The lesson's subject was deleted: nothing to count, move on (v2.3 D5).
  if (!l) return true
  const runs = l[c.runs] + 1
  const failed = runs >= MAX_RUNS
  deps.db
    .update(lesson)
    .set({
      [c.runs]: runs,
      [c.running]: null,
      ...(failed ? { [c.failure]: "could_not_finish" as const } : {}),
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
  return restart(deps, lessonId, "note")
}

/**
 * The same for a lesson whose preparing stopped (D116). Only the learner's
 * press of Try again passes `resetCap`, which counts the preparation's tokens
 * from zero; opening the subject's page leaves a preparation stopped by its
 * cap stopped (D84).
 */
export function retryPrepare(
  deps: CallDeps,
  lessonId: string,
  options: { resetCap?: boolean } = {}
): boolean {
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.endedAt !== null || l.preparedAt !== null) return false
  if (jobs().has(lessonId)) return false
  if (l.prepareFailure === null) return false
  return restart(
    deps,
    lessonId,
    "prepare",
    options.resetCap ? { prepareTokens: 0 } : {}
  )
}

function restart(
  deps: CallDeps,
  lessonId: string,
  kind: Kind,
  extra: { prepareTokens?: number } = {}
): boolean {
  const c = COLS[kind]
  deps.db
    .update(lesson)
    .set({ [c.runs]: 0, [c.failure]: null, [c.running]: null, ...extra })
    .where(eq(lesson.id, lessonId))
    .run()
  const reg = deps.connection.activeRegistrationId()
  if (reg) deps.connection.clearUsageLimit(reg)
  wakeLesson(lessonId)
  kickAfter(deps)
  return true
}

/** One run of the note's call, saved in one transaction. */
async function noteBody(
  deps: CallDeps,
  lessonId: string,
  signal: AbortSignal
): Promise<void> {
  const { db } = deps
  const registration = deps.connection.activeRegistrationId()
  if (!registration) throw new ConnectionUnavailable("not_connected")
  const request = buildAfterRequest(db, lessonId, today(deps.now()))
  const done = await deps.connection.respond(
    registration,
    {
      ...request,
      tools: [AFTER_TOOL],
      tool_choice: { type: "function", name: AFTER_TOOL_NAME },
      parallel_tool_calls: false,
    },
    { signal }
  )
  signal.throwIfAborted()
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
}

async function run(
  deps: CallDeps,
  lessonId: string,
  kind: Kind,
  signal: AbortSignal
): Promise<void> {
  const { db } = deps
  const c = COLS[kind]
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
      await (kind === "note" ? noteBody : prepareBody)(deps, lessonId, signal)
      return
    } catch (error) {
      // The subject was deleted: end quietly, write nothing (v2.3 D5).
      if (signal.aborted) return
      const failure = failureOf(error)
      if (failure === "could_not_finish" && slept) {
        // The computer slept: a cut-off run, not a failure of the job (D105).
        if (cutOff(deps, lessonId, kind)) return
        db.update(lesson)
          .set({ [c.running]: deps.now() })
          .where(eq(lesson.id, lessonId))
          .run()
        continue
      }
      db.update(lesson)
        .set({ [c.failure]: failure, [c.running]: null })
        .where(eq(lesson.id, lessonId))
        .run()
      wakeLesson(lessonId)
      return
    } finally {
      clearInterval(timer)
    }
  }
}
