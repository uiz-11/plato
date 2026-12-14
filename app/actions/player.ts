"use server"

import { refresh } from "next/cache"
import { redirect, RedirectType, unstable_rethrow } from "next/navigation"
import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { Id } from "@/lib/content/schema"
import {
  lookBackScreens,
  type LookBackScreen,
} from "@/components/plato/player/look-back-screens"
import { isTransientDbError } from "@/lib/dal/errors"
import { readExpected, readLookBack } from "@/lib/dal/lookback"
import {
  applyPlayerEvent,
  exitPlayerSession,
  saveDraftText,
  undoPlayerSkip,
} from "@/lib/dal/player"
import type {
  EventResult,
  ExpectedPosition,
  PlayerEnvelope,
} from "@/lib/engine/player"

// The player's actions (§8.3, §8.4). Every input is parsed here: actions are
// reachable by direct POST.

const SessionId = z.uuid()
const Index = z.number().int().min(0)

const SessionPosition = z.discriminatedUnion("unit", [
  z.strictObject({
    unit: z.literal("reviews"),
    index: Index,
    answered: z.uuid().optional(),
  }),
  z.strictObject({ unit: z.literal("lesson"), lessonId: Id }),
  z.strictObject({
    unit: z.literal("checkpoint"),
    moduleId: Id,
    index: Index,
    answered: z.uuid().optional(),
  }),
  z.strictObject({
    unit: z.literal("end"),
    screen: z.enum(["course-complete", "summary"]),
  }),
])

const LessonPosition = z.union([
  z.strictObject({ step: z.literal("guess"), index: Index }),
  z.strictObject({ step: z.literal("read") }),
  z.strictObject({
    step: z.literal("recall"),
    phase: z.enum(["write", "tick"]),
  }),
  z.strictObject({
    step: z.literal("recall"),
    phase: z.literal("exercises"),
    index: Index,
    answered: z.uuid().optional(),
  }),
  z.strictObject({ step: z.literal("done") }),
])

const Grade = z.enum(["forgot", "partly", "remembered"])
const Text = z.string().max(20_000)

// A plain union: two strict `short` shapes share the discriminator.
const ExerciseResponse = z.union([
  z.strictObject({ type: z.literal("mc"), optionId: Id }),
  z.strictObject({ type: z.literal("scenario"), optionId: Id }),
  z.strictObject({ type: z.literal("fill"), text: Text }),
  z.strictObject({ type: z.literal("spot"), sentenceId: Id, fixId: Id }),
  // A short answer is ticked, or rated once in Recall (v1.4 D12); which one
  // fits where is checked by `checkShortResponse`.
  z.strictObject({
    type: z.literal("short"),
    text: Text,
    ticked: z.array(Index).max(20),
  }),
  z.strictObject({
    type: z.literal("short"),
    text: Text,
    rating: z.enum(["not", "partly", "right"]),
  }),
  // A Recall short answer a correction affects: no rating (v1.5 D37); the
  // player refuses it for an exercise that is not affected.
  z.strictObject({
    type: z.literal("short"),
    text: Text,
    unrated: z.literal(true),
  }),
])

const ItemAnswer = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("rating"),
    grade: Grade,
    typed: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal("exercise"),
    response: ExerciseResponse,
    confidence: z.enum(["sure", "not_sure", "guess"]).nullable(),
  }),
])

// Each task adds the events of the screens it builds (§15).
const PlayerEvent = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("guess-lock"), optionId: Id }),
  // The answer to the Recall question (v1.3 D27).
  z.strictObject({
    kind: z.literal("read-done"),
    recall: z.enum(["now", "stop"]).optional(),
  }),
  z.strictObject({ kind: z.literal("skip-lesson") }),
  z.strictObject({ kind: z.literal("answer"), answer: ItemAnswer }),
  z.strictObject({ kind: z.literal("answer-next") }),
  z.strictObject({ kind: z.literal("recall-write"), text: Text }),
  z.strictObject({
    kind: z.literal("recall-tick"),
    ticked: z.array(Id).max(20),
  }),
  z.strictObject({ kind: z.literal("budget-end") }),
  z.strictObject({ kind: z.literal("continue") }),
])

/**
 * Active time only feeds the soft budget and the summary's minutes, so an
 * implausible value (a tab left visible for weeks) is clamped, not refused:
 * refusing it would refuse every later event too.
 */
const MAX_ACTIVE_MS = 7 * 24 * 60 * 60 * 1000
const ActiveMs = z
  .number()
  .min(0)
  .transform((ms) => Math.min(ms, MAX_ACTIVE_MS))

const Envelope = z.strictObject({
  id: z.uuid(),
  expected: z.strictObject({
    session: SessionPosition,
    lesson: LessonPosition.nullable(),
  }),
  activeMs: ActiveMs,
  event: PlayerEvent,
})

const Draft = z.strictObject({
  key: z.string().max(300),
  text: Text,
  updatedAt: z.number().int().min(0),
})

/**
 * A server-side failure that retrying cannot fix becomes a typed refusal, so
 * the client stops and shows where the session is. A transient one is
 * thrown, and the client retries the same event (§8.4). Redirects and
 * not-found pass through to Next.
 */
async function refusing(run: () => Promise<EventResult>): Promise<EventResult> {
  try {
    return await run()
  } catch (error) {
    unstable_rethrow(error)
    if (isTransientDbError(error)) throw error
    console.error(error)
    return { ok: false, refused: true }
  }
}

/** A progress event inside a unit (§8.4). Nothing on the page changes. */
export async function recordEvent(
  sessionId: unknown,
  event: unknown
): Promise<EventResult> {
  await requireLearner()
  return refusing(() =>
    applyPlayerEvent(
      SessionId.parse(sessionId),
      Envelope.parse(event) as PlayerEnvelope
    )
  )
}

/**
 * A unit's last event: applied like any other, then the next unit or the end
 * screens arrive in the same round trip (§8.4).
 */
export async function finishUnit(
  sessionId: unknown,
  event: unknown
): Promise<EventResult> {
  await requireLearner()
  const result = await refusing(() =>
    applyPlayerEvent(
      SessionId.parse(sessionId),
      Envelope.parse(event) as PlayerEnvelope
    )
  )
  if (result.ok) refresh()
  return result
}

/**
 * **×**: saves drafts and the active time, then returns to where the session
 * started, after the course completion screen if it earned one (§7.7, #28).
 */
export async function exitSession(
  sessionId: unknown,
  activeMs: unknown,
  drafts: unknown
): Promise<EventResult> {
  await requireLearner()
  let leaveTo: string | null = null
  const result = await refusing(async () => {
    ;({ leaveTo } = await exitPlayerSession(SessionId.parse(sessionId), {
      activeMs: ActiveMs.parse(activeMs),
      drafts: z.array(Draft).max(50).parse(drafts),
    }))
    return { ok: true }
  })
  refresh()
  // Replace: Back must not return to the session just left.
  if (leaveTo) redirect(leaveTo, RedirectType.replace)
  return result
}

/**
 * Undo on the player's "Lesson N skipped" toast (§8.3): clears `skipped` and
 * returns the session to the lesson at its saved position.
 */
export async function undoSkip(
  sessionId: unknown,
  lessonId: unknown,
  skipEventId: unknown
): Promise<EventResult> {
  await requireLearner()
  const result = await refusing(() =>
    undoPlayerSkip(
      SessionId.parse(sessionId),
      Id.parse(lessonId),
      z.uuid().parse(skipEventId)
    )
  )
  refresh()
  return result
}

/** Typed text, on blur (§8.4). */
export async function saveDraft(input: unknown): Promise<void> {
  await requireLearner()
  await saveDraftText(Draft.parse(input))
}

/**
 * The look-back (v1.3 D12, D39): what the session has finished, as screens
 * with their content rendered here. Read-only; `ok: false` when it cannot be
 * read, and the client then does not open it.
 */
export async function lookBack(
  sessionId: unknown
): Promise<{ ok: true; screens: LookBackScreen[] } | { ok: false }> {
  await requireLearner()
  try {
    const list = await readLookBack(SessionId.parse(sessionId))
    return { ok: true, screens: lookBackScreens(list) }
  } catch (error) {
    unstable_rethrow(error)
    console.error(error)
    return { ok: false }
  }
}

/** The position the session is at, for **Back to …** to compare (D39). */
export async function currentPlace(
  sessionId: unknown
): Promise<{ ok: true; expected: ExpectedPosition } | { ok: false }> {
  await requireLearner()
  try {
    return {
      ok: true,
      expected: await readExpected(SessionId.parse(sessionId)),
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error(error)
    return { ok: false }
  }
}
