// What the lesson page can do (v2 plan: A turn, Two pages open; decisions
// D9, D10, D14). Each action answers with the lesson's state, and none of the
// repeatable ones does anything twice.

import { and, eq, isNull } from "drizzle-orm"

import { lesson, point, turn } from "@/lib/db/schema"

import { startCall, stopCall, type CallDeps } from "./call"
import { copyOfMemory } from "./context"
import { decide, leaveLesson } from "./ending"
import { wakeLesson } from "./events"
import { limitReached, signal } from "./limits"
import {
  entryByClientId,
  entryCount,
  lastEntryId,
  getLesson,
  readState,
  saveLearnerWords,
  type LessonState,
} from "./lessons"
import { startSubject } from "./meeting"
import { countChars } from "./pieces"

export const MAX_SAY = 10_000

/** What the first meeting's page opens with, before anything is saved (D69). */
export const FIRST_QUESTION = "What do you want to learn?"

export interface Answer {
  status: number
  body: {
    error?: string
    id?: number
    duplicate?: boolean
    /** A new subject's first lesson: the page goes there (D69). */
    lessonId?: string
    state?: LessonState
  }
}

const stateOf = (deps: CallDeps, lessonId: string) =>
  readState(deps.db, lessonId) ?? undefined

const answer = (
  deps: CallDeps,
  lessonId: string,
  status = 200,
  extra: Partial<Answer["body"]> = {}
): Answer => ({ status, body: { ...extra, state: stateOf(deps, lessonId) } })

const refuse = (status: number, error: string): Answer => ({
  status,
  body: { error },
})

/** The learner's message. The page's id comes first (D9), then the running call. */
export function say(
  deps: CallDeps,
  lessonId: string,
  input: { id?: unknown; text?: unknown }
): Answer {
  decide(deps, lessonId)
  const l = getLesson(deps.db, lessonId)
  if (!l) return refuse(404, "No such lesson")
  const { id, text } = input
  if (typeof id !== "string" || !/^[\w-]{8,64}$/.test(id))
    return refuse(400, "Send { id, text } with an id the page made")
  if (
    typeof text !== "string" ||
    !/\S/.test(text) ||
    countChars(text) > MAX_SAY
  )
    return refuse(400, "Send { id, text } with some words")
  const hit = entryByClientId(deps.db, lessonId, id)
  if (hit) return answer(deps, lessonId, 200, { id: hit.id, duplicate: true })
  if (l.endedAt !== null) return refuse(409, "The lesson has ended")
  if (l.agreedAt !== null && l.startedAt === null)
    return refuse(409, "The lesson has not been started")
  if (readState(deps.db, lessonId)?.writing)
    return refuse(409, "The tutor is writing")
  // Sending is a signal too, added before the limit is checked (D92).
  signal(deps.db, lessonId, deps.now())
  let entryId: number
  try {
    entryId = saveLearnerWords(deps.db, lessonId, id, text, deps.now())
  } catch (error) {
    if (!/UNIQUE/.test(String(error))) throw error
    const first = entryByClientId(deps.db, lessonId, id)
    if (!first) throw error
    return answer(deps, lessonId, 200, { id: first.id, duplicate: true })
  }
  // Whether this is the last turn is decided here, once, after the message and
  // its signal; the request and the end of the turn both read it (D91, D94).
  if (limitReached(deps.db, lessonId))
    deps.db
      .update(lesson)
      .set({ finalTurn: true })
      .where(eq(lesson.id, lessonId))
      .run()
  startCall(deps, lessonId, { byLearner: true })
  return answer(deps, lessonId, 200, { id: entryId })
}

/** Stop names the call it is about (D10). */
export function stop(
  deps: CallDeps,
  lessonId: string,
  callId: unknown
): Answer {
  if (!getLesson(deps.db, lessonId)) return refuse(404, "No such lesson")
  if (typeof callId === "string") stopCall(callId)
  return answer(deps, lessonId)
}

/** Try again names the failed call it is about (D10). */
export function retry(
  deps: CallDeps,
  lessonId: string,
  callId: unknown
): Answer {
  decide(deps, lessonId)
  if (!getLesson(deps.db, lessonId)) return refuse(404, "No such lesson")
  const s = readState(deps.db, lessonId)!
  if (
    typeof callId === "string" &&
    !s.ended &&
    !s.writing &&
    s.failure !== null &&
    s.callId === callId
  )
    startCall(deps, lessonId, {
      byLearner: true,
      notes: ["Go on from the last thing on the page."],
    })
  return answer(deps, lessonId)
}

/** Start on a prepared lesson; pressed again, or on two pages, it counts once. */
export function start(deps: CallDeps, lessonId: string): Answer {
  decide(deps, lessonId)
  const l = getLesson(deps.db, lessonId)
  if (!l) return refuse(404, "No such lesson")
  // A lesson not prepared yet is not started (D127).
  if (
    l.agreedAt !== null &&
    l.startedAt === null &&
    l.endedAt === null &&
    l.preparedAt === null
  )
    return refuse(409, "This lesson is not ready yet")
  if (l.agreedAt !== null && l.startedAt === null && l.endedAt === null) {
    const changed = deps.db
      .update(lesson)
      .set({
        startedAt: deps.now(),
        lastHereAt: deps.now(),
        // The limit counts from Start, however long the lesson waited (D91).
        hereMs: 0,
        startEntryId: lastEntryId(deps.db, lessonId),
        memoryCopy: copyOfMemory(deps.db),
      })
      .where(and(eq(lesson.id, lessonId), isNull(lesson.startedAt)))
      .run().changes
    if (changed)
      startCall(deps, lessonId, {
        byLearner: true,
        notes: ["The lesson begins now."],
      })
  }
  // The meeting about what to learn next, started with nothing said yet: the
  // tutor opens it, once (D78). The first meeting of a new subject has no
  // points and starts with the learner's words instead.
  if (l.agreedAt === null && l.endedAt === null) {
    const hasPoints = deps.db
      .select({ id: point.id })
      .from(point)
      .where(eq(point.subjectId, l.subjectId))
      .get()
    const hasCall = deps.db
      .select({ id: turn.id })
      .from(turn)
      .where(eq(turn.lessonId, lessonId))
      .get()
    if (hasPoints && !hasCall && entryCount(deps.db, lessonId) === 0) {
      signal(deps.db, lessonId, deps.now())
      startCall(deps, lessonId, {
        byLearner: true,
        notes: [
          "The learner has come to talk about what to learn next. Open the meeting.",
        ],
      })
    }
  }
  return answer(deps, lessonId)
}

/** The page says the learner is there (plan: Time and the limit; D92). */
export function here(deps: CallDeps, lessonId: string): Answer {
  decide(deps, lessonId)
  if (!getLesson(deps.db, lessonId)) return refuse(404, "No such lesson")
  signal(deps.db, lessonId, deps.now())
  return answer(deps, lessonId)
}

/** Leaving for another page of Plato (plan: How a lesson ends; D96). */
export function leave(deps: CallDeps, lessonId: string): Answer {
  if (!getLesson(deps.db, lessonId)) return refuse(404, "No such lesson")
  leaveLesson(deps, lessonId)
  return answer(deps, lessonId)
}

/**
 * The first words of a new subject (D69). Nothing is saved before them, so a
 * first meeting left without a word leaves no subject. The same id sent again
 * answers with the lesson it made.
 */
export function sayNew(
  deps: CallDeps,
  input: { id?: unknown; text?: unknown }
): Answer {
  const { id, text } = input
  if (typeof id !== "string" || !/^[\w-]{8,64}$/.test(id))
    return refuse(400, "Send { id, text } with an id the page made")
  if (
    typeof text !== "string" ||
    !/\S/.test(text) ||
    countChars(text) > MAX_SAY
  )
    return refuse(400, "Send { id, text } with some words")
  if (!deps.connection.activeRegistrationId())
    return refuse(409, "Connect ChatGPT first")
  const made = startSubject(deps.db, id, text, FIRST_QUESTION, deps.now())
  if (!made.duplicate) {
    wakeLesson(made.lessonId)
    startCall(deps, made.lessonId, { byLearner: true })
  }
  return answer(deps, made.lessonId, 200, {
    id: made.entryId,
    duplicate: made.duplicate || undefined,
    lessonId: made.lessonId,
  })
}
