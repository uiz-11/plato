// One model call of a lesson (v2 plan: A turn, Failures; decisions D4–D10,
// D13, D14). The call belongs to the server, not to the request that began
// it: a closed page does not stop it.

import { randomUUID } from "node:crypto"

import { and, eq, isNull, max } from "drizzle-orm"

import { ConnectionUnavailable } from "@/lib/chatgpt/connection"
import type { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { ProviderError } from "@/lib/chatgpt/errors"
import type { StreamEvent } from "@/lib/chatgpt/responses"
import { today } from "@/lib/clock"
import type { Db } from "@/lib/db/client"
import { entry, lesson, turn, type LessonFailure } from "@/lib/db/schema"

import {
  developer,
  buildRequest,
  carriesMaterial,
  PAGE_TOOL,
  PAGE_TOOL_NAME,
  refusedNote,
  shownPointIds,
} from "./context"
import { kickAfter } from "./after"
import { wakeLesson } from "./events"
import {
  getLesson,
  lastEntryId,
  pointIdsOf,
  saveTutorPiece,
  setFailure,
} from "./lessons"
import { endLesson } from "./limits"
import { agree, changeOutline, setName } from "./meeting"
import { failureOf } from "./failure"
import { silenceMs } from "./silence"
import { checkPiece, PieceScanner } from "./pieces"

/** How many times Plato asks the tutor to go on in one turn (D7). */
export const MAX_FOLLOW_UPS = 2

export interface CallDeps {
  db: Db
  connection: Pick<
    ChatGPTConnection,
    "respond" | "activeRegistrationId" | "clearUsageLimit"
  >
  now: () => number
  /** The sleep timer's period for the work after a lesson, in ms; a test makes it short. */
  afterTickMs?: number
  /** False: no lesson is made or prepared (tests of other things; D113). */
  prepare?: boolean
  /** Fetches a page; a test gives its own. */
  fetchPage?: typeof import("@/lib/tutor/web").fetchPublic
}

interface Running {
  abort: AbortController
  /** Why it was aborted: Stop, silence, or its subject deleted (v2.3 D1). */
  why: "stop" | "silent" | "deleted" | null
  done: Promise<void>
  lessonId: string
}

const g = globalThis as {
  __platoTutorCalls?: Map<string, Running>
}
const calls = () => (g.__platoTutorCalls ??= new Map())

/** The ids of the calls this process is running. */
export function runningCalls(): ReadonlySet<string> {
  return new Set(calls().keys())
}

/** Resolves when every call of this process has ended (for tests). */
export async function idle(): Promise<void> {
  while (calls().size)
    await Promise.all([...calls().values()].map((c) => c.done))
}

/**
 * Aborts every running call of a lesson in `lessonIds`, for a subject being
 * deleted: it saves nothing and asks nothing more (v2.3 D1, D2). How many.
 */
export function abortLessons(lessonIds: ReadonlySet<string>): number {
  let n = 0
  for (const r of calls().values()) {
    if (!lessonIds.has(r.lessonId)) continue
    r.why = "deleted"
    r.abort.abort()
    n++
  }
  return n
}

/** Ends the running call `callId` with Stop; false if it is not running (D10). */
export function stopCall(callId: string): boolean {
  const r = calls().get(callId)
  if (!r) return false
  r.why = "stop"
  r.abort.abort()
  return true
}

export interface StartOptions {
  /** A learner's action: clears a reported usage limit first (D14). */
  byLearner: boolean
  /** Developer notes added to this call's input. */
  notes?: string[]
  followUp?: number
}

/**
 * Starts a call unless the lesson already has one running (its unique index
 * decides). Returns the call's id, or null.
 */
export function startCall(
  deps: CallDeps,
  lessonId: string,
  opts: StartOptions
): string | null {
  const { db } = deps
  const l = getLesson(db, lessonId)
  if (!l) return null
  const id = randomUUID()
  try {
    db.transaction((tx) => {
      const seq =
        (tx
          .select({ m: max(turn.seq) })
          .from(turn)
          .where(eq(turn.lessonId, lessonId))
          .get()?.m ?? 0) + 1
      tx.insert(turn)
        .values({
          id,
          lessonId,
          seq,
          afterEntryId: lastEntryId(tx as unknown as Db, lessonId),
          state: "running",
          startedAt: deps.now(),
        })
        .run()
      tx.update(lesson)
        .set({ failure: null })
        .where(eq(lesson.id, lessonId))
        .run()
    })
  } catch (error) {
    if (/UNIQUE/.test(String(error))) return null
    throw error
  }
  // A call really starts: only now does the learner's action clear the limit.
  if (opts.byLearner) {
    const reg = deps.connection.activeRegistrationId()
    if (reg) deps.connection.clearUsageLimit(reg)
  }
  wakeLesson(lessonId)
  const running: Running = {
    abort: new AbortController(),
    why: null,
    done: Promise.resolve(),
    lessonId,
  }
  calls().set(id, running)
  running.done = run(deps, lessonId, id, running, opts)
    .catch(() => {})
    .finally(() => calls().delete(id))
  return id
}

export { failureOf } from "./failure"

async function run(
  deps: CallDeps,
  lessonId: string,
  turnId: string,
  self: Running,
  opts: StartOptions
): Promise<void> {
  const { db } = deps
  const l = getLesson(db, lessonId)!
  // Whether this lesson began as a meeting: its outline is only shown until the
  // learner agrees (D73), and it has no close or taught points.
  const inMeeting = l.agreedAt === null
  const points = pointIdsOf(db, l.subjectId)
  // The points the tutor is shown, once for the whole reply: a second outline
  // in it is judged by what the tutor saw, not by what the first one made (D74).
  const shown = shownPointIds(db, l.subjectId)
  // One scanner for each output item: two `page` calls in a response are two
  // argument streams, and neither may run into the other.
  const scanners = new Map<number, PieceScanner>()
  const scannerOf = (index: number) => {
    let s = scanners.get(index)
    if (!s) scanners.set(index, (s = new PieceScanner()))
    return s
  }
  let created = 0
  let restartedAfterPiece = false
  const refused: string[] = []
  const startedAt = Date.now() // real clock: a duration, D11
  let firstPieceMs: number | null = null
  let questionSaved = false
  let silence: ReturnType<typeof setTimeout> | null = null
  const limit = silenceMs()
  const touch = () => {
    if (silence) clearTimeout(silence)
    // The real clock, so a frozen test clock does not freeze it (D8).
    silence = setTimeout(() => {
      // A delete that came first stays a delete (v2.3 D2).
      if (self.why === "deleted") return
      self.why = "silent"
      self.abort.abort()
    }, limit)
  }
  const handle = (piece: unknown) => {
    if (self.why || questionSaved) return
    const checked =
      typeof piece === "object" && piece !== null && "unreadable" in piece
        ? ({ ok: false, reason: "A piece was not readable JSON" } as const)
        : checkPiece(piece, points)
    if (!checked.ok) {
      refused.push(checked.reason)
      return
    }
    saveTutorPiece(db, lessonId, turnId, checked.piece, deps.now())
    if (checked.piece.type === "outline" && !inMeeting)
      changeOutline(db, l.subjectId, checked.piece, shown)
    firstPieceMs ??= Date.now() - startedAt // real clock: a duration, D11
    if (checked.piece.type === "question") questionSaved = true
  }
  const onEvent = (event: StreamEvent) => {
    touch()
    // The request is sent again when the session is refreshed inside a stream:
    // start over if nothing was saved, fail the turn if something was.
    if (event.type === "response.created" && ++created > 1) {
      if (firstPieceMs !== null) restartedAfterPiece = true
      else {
        scanners.clear()
        refused.length = 0
      }
    }
    if (
      event.type === "response.function_call_arguments.delta" &&
      typeof event.delta === "string" &&
      !restartedAfterPiece
    )
      for (const p of scannerOf(Number(event.output_index) || 0).push(
        event.delta
      ))
        handle(p)
  }
  try {
    const registration = deps.connection.activeRegistrationId()
    if (!registration) throw new ConnectionUnavailable("not_connected")
    const { instructions, input } = buildRequest(
      db,
      lessonId,
      today(deps.now())
    )
    const carried = carriesMaterial(db, lessonId)
    for (const note of [
      refusedNote(db, lessonId, turnId),
      ...(opts.notes ?? []),
    ])
      if (note) input.push(developer(note))
    touch()
    const done = await deps.connection.respond(
      registration,
      {
        instructions,
        input,
        tools: [PAGE_TOOL],
        tool_choice: { type: "function", name: PAGE_TOOL_NAME },
        parallel_tool_calls: false,
      },
      { signal: self.abort.signal, onEvent }
    )
    if (silence) clearTimeout(silence)
    // Stop that landed after the last chunk still ends the turn as stopped (D10).
    if (self.why === "stop" || self.why === "deleted")
      throw new DOMException("Stopped", "AbortError")
    if (restartedAfterPiece)
      throw new Error("The stream started again after a piece was saved")
    // A provider that sent no argument deltas still gave the whole call.
    // Only when no argument came by stream: the stream's `output_index` and
    // this list's places need not agree.
    if ([...scanners.values()].every((s) => !s.all()))
      done.output.forEach((o, i) => {
        if (o.type !== "function_call" || o.name !== PAGE_TOOL_NAME) return
        if (typeof o.arguments === "string")
          for (const p of scannerOf(i).push(o.arguments)) handle(p)
      })
    const rests = [...scanners.values()].map((s) => readRest(s.all()))
    const rest = { taught: rests.flatMap((r) => r.taught) }
    const closes = !inMeeting && rests.some((r) => r.close)
    const names = rests.flatMap((r) => (r.name === null ? [] : [r.name]))
    const agreed = rests.flatMap((r) => (r.agreed === null ? [] : [r.agreed]))
    // The tutor claims the agreement; Plato decides (D71).
    let agreement: ReturnType<typeof agree> | null = null
    db.transaction((tx) => {
      for (const name of names) setName(tx as unknown as Db, l.subjectId, name)
      if (inMeeting && agreed.length) {
        agreement = agree(
          tx as unknown as Db,
          lessonId,
          agreed.at(-1),
          deps.now()
        )
        if (!agreement.ok) refused.push(agreement.reason!)
      }
      if (carried)
        tx.update(lesson)
          .set({ materialGiven: true })
          .where(eq(lesson.id, lessonId))
          .run()
      tx.update(turn)
        .set({
          state: "done",
          output: [...scanners.values()].map((s) => s.all()).join("\n"),
          taught: JSON.stringify(
            (inMeeting ? [] : rest.taught).filter(
              (id) =>
                points.has(id) &&
                mentioned(tx as unknown as Db, l.subjectId, id)
            )
          ),
          refused: JSON.stringify(refused),
          inputTokens: numberOf(done.usage?.input_tokens),
          outputTokens: numberOf(done.usage?.output_tokens),
          firstPieceMs,
          endedAt: deps.now(),
        })
        .where(eq(turn.id, turnId))
        .run()
      if (closes)
        tx.update(lesson)
          .set({ closedAt: deps.now() })
          .where(and(eq(lesson.id, lessonId), isNull(lesson.closedAt)))
          .run()
    })
    calls().delete(turnId)
    wakeLesson(lessonId)
    // The turn ends at the question (D7); without one, and with no close, ask
    // the tutor to go on, at most twice.
    const followUp = opts.followUp ?? 0
    // An agreement Plato took begins the lesson in a call of its own, with the
    // lesson's file (D73); it cannot begin inside the call that claims it.
    if ((agreement as { ok: boolean } | null)?.ok) {
      // Its material is prepared while the lesson goes on (D113).
      kickAfter(deps)
      startCall(deps, lessonId, {
        byLearner: false,
        notes: ["The outline is agreed. The lesson begins now."],
      })
      return
    }
    if (!questionSaved && !closes && followUp < MAX_FOLLOW_UPS)
      startCall(deps, lessonId, {
        byLearner: false,
        notes: ["Go on: you have not asked the learner anything yet."],
        followUp: followUp + 1,
      })
    // The last turn, at the limit, is written to its end; then Plato ends the
    // lesson whether or not the tutor closed it (D94).
    else if (
      getLesson(db, lessonId)?.finalTurn &&
      endLesson(db, lessonId, deps.now())
    )
      kickAfter(deps)
  } catch (error) {
    if (silence) clearTimeout(silence)
    // The subject was deleted: no turn, no failure, no follow-up (v2.3 D2).
    if (self.why === "deleted") return
    if (self.why === "stop") {
      endTurn(
        deps,
        lessonId,
        turnId,
        "stopped",
        null,
        "stopped",
        refused,
        firstPieceMs
      )
    } else {
      const failure =
        self.why === "silent" ? "could_not_finish" : failureOf(error)
      const reason =
        self.why === "silent"
          ? "silent"
          : error instanceof ProviderError || error instanceof Error
            ? error.message
            : "failed"
      endTurn(
        deps,
        lessonId,
        turnId,
        "failed",
        failure,
        reason,
        refused,
        firstPieceMs
      )
    }
  }
}

function endTurn(
  deps: CallDeps,
  lessonId: string,
  turnId: string,
  state: "stopped" | "failed",
  failure: LessonFailure | null,
  reason: string,
  refused: string[],
  firstPieceMs: number | null
) {
  const { db } = deps
  db.transaction((tx) => {
    tx.update(turn)
      .set({
        state,
        failure,
        reason: reason.slice(0, 300),
        refused: JSON.stringify(refused),
        firstPieceMs,
        endedAt: deps.now(),
      })
      .where(and(eq(turn.id, turnId), eq(turn.state, "running")))
      .run()
    if (failure) setFailure(tx as unknown as Db, lessonId, failure)
  })
  calls().delete(turnId)
  wakeLesson(lessonId)
}

function mentioned(db: Db, subjectId: string, pointId: string): boolean {
  void subjectId
  return (
    db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.pointId, pointId))
      .get() !== undefined
  )
}

function readRest(text: string): {
  taught: string[]
  close: boolean
  name: string | null
  agreed: string | null
} {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    return {
      taught: Array.isArray(v.taught)
        ? v.taught.filter((x): x is string => typeof x === "string")
        : [],
      close: v.close === true,
      name: typeof v.name === "string" ? v.name : null,
      agreed: typeof v.agreed === "string" ? v.agreed : null,
    }
  } catch {
    return { taught: [], close: false, name: null, agreed: null }
  }
}

const numberOf = (v: unknown) => (typeof v === "number" ? v : null)
