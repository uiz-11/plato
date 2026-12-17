// One model call of a lesson (v2 plan: A turn, Failures; decisions D4–D10,
// D13, D14). The call belongs to the server, not to the request that began
// it: a closed page does not stop it.

import { randomUUID } from "node:crypto"

import { and, eq, isNull, max } from "drizzle-orm"

import { ConnectionUnavailable, pauseReasonOf } from "@/lib/chatgpt/connection"
import type { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { ProviderError } from "@/lib/chatgpt/errors"
import type { StreamEvent } from "@/lib/chatgpt/responses"
import type { Db } from "@/lib/db/client"
import { entry, lesson, turn, type LessonFailure } from "@/lib/db/schema"

import {
  developer,
  historyOf,
  PAGE_TOOL,
  PAGE_TOOL_NAME,
  PLACEHOLDER_INSTRUCTIONS,
  refusedNote,
} from "./context"
import { wakeLesson } from "./events"
import {
  getLesson,
  lastEntryId,
  pointIdsOf,
  saveTutorPiece,
  setFailure,
} from "./lessons"
import { checkPiece, PieceScanner } from "./pieces"

/** A call that has sent nothing for this long has failed (D8). */
export const SILENCE_MS = 90_000

/** How many times Plato asks the tutor to go on in one turn (D7). */
export const MAX_FOLLOW_UPS = 2

/** The silence limit; under test hooks `PLATO_TUTOR_SILENCE_MS` replaces it (D8). */
export function silenceMs(
  env: Record<string, string | undefined> = process.env
): number {
  const v = Number(env.PLATO_TUTOR_SILENCE_MS)
  return env.PLATO_TEST_HOOKS === "1" && Number.isSafeInteger(v) && v > 0
    ? v
    : SILENCE_MS
}

export interface CallDeps {
  db: Db
  connection: Pick<
    ChatGPTConnection,
    "respond" | "activeRegistrationId" | "clearUsageLimit"
  >
  now: () => number
}

interface Running {
  abort: AbortController
  why: "stop" | "silent" | null
  done: Promise<void>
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
  }
  calls().set(id, running)
  running.done = run(deps, lessonId, id, running, opts)
    .catch(() => {})
    .finally(() => calls().delete(id))
  return id
}

const FAILURE_LINE: Record<string, LessonFailure> = {
  usage_limit: "usage_limit",
  not_eligible: "cannot_use",
  access_lost: "cannot_use",
  different_account: "cannot_use",
}

/** The line a failure shows under the box (plan: Failures). */
export function failureOf(error: unknown): LessonFailure {
  const pause = pauseReasonOf(error)
  if (pause) return FAILURE_LINE[pause] ?? "cannot_use"
  if (error instanceof ConnectionUnavailable) return "cannot_use"
  return "could_not_finish"
}

async function run(
  deps: CallDeps,
  lessonId: string,
  turnId: string,
  self: Running,
  opts: StartOptions
): Promise<void> {
  const { db } = deps
  const l = getLesson(db, lessonId)!
  const points = pointIdsOf(db, l.subjectId)
  const scanner = new PieceScanner()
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
    firstPieceMs ??= Date.now() - startedAt // real clock: a duration, D11
    if (checked.piece.type === "question") questionSaved = true
  }
  const onEvent = (event: StreamEvent) => {
    touch()
    if (
      event.type === "response.function_call_arguments.delta" &&
      typeof event.delta === "string"
    )
      for (const p of scanner.push(event.delta)) handle(p)
  }
  try {
    const registration = deps.connection.activeRegistrationId()
    if (!registration) throw new ConnectionUnavailable("not_connected")
    const input = historyOf(db, lessonId)
    for (const note of [
      refusedNote(db, lessonId, turnId),
      ...(opts.notes ?? []),
    ])
      if (note) input.push(developer(note))
    touch()
    const done = await deps.connection.respond(
      registration,
      {
        instructions: PLACEHOLDER_INSTRUCTIONS,
        input,
        tools: [PAGE_TOOL],
        tool_choice: { type: "function", name: PAGE_TOOL_NAME },
      },
      { signal: self.abort.signal, onEvent }
    )
    if (silence) clearTimeout(silence)
    // A provider that sent no argument deltas still gave the whole call.
    const call = done.output.find(
      (o) => o.type === "function_call" && o.name === PAGE_TOOL_NAME
    )
    if (!scanner.all() && typeof call?.arguments === "string")
      for (const p of scanner.push(call.arguments)) handle(p)
    const rest = readRest(scanner.all())
    const closes = rest.close === true
    db.transaction((tx) => {
      tx.update(turn)
        .set({
          state: "done",
          output: scanner.all(),
          taught: JSON.stringify(
            rest.taught.filter(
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
    if (!questionSaved && !closes && followUp < MAX_FOLLOW_UPS)
      startCall(deps, lessonId, {
        byLearner: false,
        notes: ["Go on: you have not asked the learner anything yet."],
        followUp: followUp + 1,
      })
  } catch (error) {
    if (silence) clearTimeout(silence)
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

function readRest(text: string): { taught: string[]; close: boolean } {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    return {
      taught: Array.isArray(v.taught)
        ? v.taught.filter((x): x is string => typeof x === "string")
        : [],
      close: v.close === true,
    }
  } catch {
    return { taught: [], close: false }
  }
}

const numberOf = (v: unknown) => (typeof v === "number" ? v : null)
