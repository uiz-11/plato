import { randomUUID } from "node:crypto"

import { eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import {
  answerNote,
  attempt,
  conceptSchedule,
  draft,
  guessAnswer,
  lessonProgress,
  session,
  shownUpDay,
} from "@/lib/db/schema"
import type { ExpectedPosition, PlayerEvent } from "@/lib/engine/player"
import type { ReviewQueueItem } from "@/lib/engine/session"
import type { SessionPosition as SessionRowPosition } from "@/lib/engine/types"
import {
  ENC,
  LEAP,
  lockGate,
  putLesson,
  putSchedule,
  setNow,
  setupDal,
} from "@/test/dal"

import { sessionWork } from "@/lib/engine/labels"
import { lessonUnitEstimate } from "@/lib/engine/session"

import { loadCourseState, reviewsAnsweredOn } from "./load"
import {
  applyPlayerEvent,
  exitPlayerSession,
  getPlayerUnit,
  readDraftKey,
  recallDraftKey,
  reviewDraftKey,
  saveDraftText,
  shortDraftKey,
  warmupDraftKey,
  undoPlayerSkip,
  type PlayerView,
} from "./player"
import { NOTE_MAX_CHARS } from "./notes"
import { getSyllabusView } from "./course"
import { startNewSession } from "./sessions"
import { getTodayView } from "./today"

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

let db: Db
let close: () => void
let at: number
const DAY = "2026-11-24"
/** The key Add to your answers saved a board's draft under before v1.4. */
const noteDraftKey = (courseId: string, lessonId: string, kq: string) =>
  `note:${courseId}:${lessonId}:${kq}`
const LEAP_CONCEPTS = ["c-tropical-year", "c-julian", "c-gregorian-rule"]

beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow(`${DAY}T12:00:00Z`)
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

const digestOf = async (p: Promise<unknown>) =>
  ((await p.catch((e: unknown) => e)) as { digest?: string }).digest ?? ""

/** The leap-years lesson done three days ago, with its concepts due today. */
function leapDue(cursor = 0) {
  putLesson(db, LEAP, "leap-rule", { at: at - 3 * 864e5, day: "2026-11-21" })
  for (const id of LEAP_CONCEPTS)
    putSchedule(db, LEAP, id, {
      dueDay: DAY,
      lastEventDay: "2026-11-21",
      versionCursor: cursor,
    })
}

const sessionRow = (id: string) =>
  db
    .select()
    .from(session)
    .all()
    .find((s) => s.id === id)!

function send(
  sessionId: string,
  view: Pick<PlayerView, "expected">,
  event: PlayerEvent,
  id = randomUUID(),
  activeMs = 1000
) {
  return applyPlayerEvent(sessionId, {
    id,
    expected: view.expected,
    activeMs,
    event,
  })
}

const rate = (grade: "forgot" | "partly" | "remembered" = "remembered") =>
  ({ kind: "answer", answer: { kind: "rating", grade } }) as const

const reviewsAt = (index: number, answered?: string): ExpectedPosition => ({
  session: answered
    ? { unit: "reviews", index, answered }
    : { unit: "reviews", index },
  lesson: null,
})

describe("a reviews-only session", () => {
  it("shows the review block with every item rendered", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const view = await getPlayerUnit(id)
    expect(view.frame).toMatchObject({
      title: "Reviews",
      timer: "live",
      steps: null,
    })
    expect(view.expected).toEqual(reviewsAt(0))
    expect(view.unitKey).toBe("reviews")
    if (view.unit.kind !== "reviews") throw new Error(view.unit.kind)
    expect(view.unit.index).toBe(0)
    expect(view.unit.answered).toBeNull()
    expect(view.unit.items.map((i) => i.conceptId).sort()).toEqual(
      [...LEAP_CONCEPTS].sort()
    )
    expect(view.unit.items[0]).toMatchObject({
      courseId: LEAP,
      courseTitle: "Why leap years exist",
      version: { kind: "prompt" },
    })
  })

  it("records a rating: attempt, schedule, version and showing up", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const view = await getPlayerUnit(id)
    const eventId = randomUUID()
    expect(await send(id, view, rate("remembered"), eventId, 4000)).toEqual({
      ok: true,
    })

    const [a] = db.select().from(attempt).all()
    const item = (sessionRow(id).reviewQueue as ReviewQueueItem[])[0]
    expect(a).toMatchObject({
      id: eventId,
      sessionId: id,
      context: "review",
      courseId: LEAP,
      conceptId: item.conceptId,
      exerciseId: null,
      grade: "remembered",
      correct: null,
      isRetry: false,
      day: DAY,
    })
    const sched = db
      .select()
      .from(conceptSchedule)
      .all()
      .find((s) => s.conceptId === item.conceptId)!
    expect(sched).toMatchObject({
      lastEventDay: DAY,
      laterDayReviews: 1,
      lastGrade: "remembered",
      versionCursor: 1,
    })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "reviews", index: 0, answered: eventId },
      lastEventId: eventId,
      activeMs: 4000,
    })
    expect(db.select().from(shownUpDay).all()).toEqual([{ day: DAY }])

    // A reload shows the answer instead of asking again.
    const reloaded = await getPlayerUnit(id)
    expect(reloaded.expected).toEqual(reviewsAt(0, eventId))
    if (reloaded.unit.kind !== "reviews") throw new Error()
    expect(reloaded.unit.answered).toEqual({
      attemptId: eventId,
      grade: "remembered",
      answer: { kind: "rating", grade: "remembered" },
      correct: null,
      confidence: null,
      selfMark: null,
    })
  })

  it("treats a re-sent event as done", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const view = await getPlayerUnit(id)
    const eventId = randomUUID()
    await send(id, view, rate(), eventId)
    expect(await send(id, view, rate(), eventId)).toEqual({ ok: true })
    expect(db.select().from(attempt).all()).toHaveLength(1)

    const next = randomUUID()
    const answered = { expected: reviewsAt(0, eventId) }
    await send(id, answered, { kind: "answer-next" }, next)
    // The answer, re-sent after a later event: its attempt exists.
    expect(await send(id, view, rate(), eventId)).toEqual({ ok: true })
    expect(await send(id, answered, { kind: "answer-next" }, next)).toEqual({
      ok: true,
    })
    expect(sessionRow(id).position).toEqual({ unit: "reviews", index: 1 })
  })

  it("ignores an event sent from a stale position", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const before = sessionRow(id)
    expect(await send(id, { expected: reviewsAt(1) }, rate())).toEqual({
      ok: false,
      stale: true,
    })
    expect(db.select().from(attempt).all()).toEqual([])
    expect(sessionRow(id)).toEqual(before)
  })

  it("refuses an answer of the wrong kind", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const view = await getPlayerUnit(id)
    await expect(
      send(id, view, {
        kind: "answer",
        answer: {
          kind: "exercise",
          response: { type: "mc", optionId: "x" },
          confidence: "sure",
        },
      })
    ).rejects.toThrow(/rating/)
    await expect(send(id, view, { kind: "answer-next" })).rejects.toThrow(
      /not answered/
    )
  })

  it("runs to its end and shows the summary", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    for (let i = 0; i < 3; i++) {
      const eventId = randomUUID()
      await send(id, { expected: reviewsAt(i) }, rate(), eventId)
      await send(
        id,
        { expected: reviewsAt(i, eventId) },
        { kind: "answer-next" }
      )
    }
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
    const view = await getPlayerUnit(id)
    expect(view.frame).toMatchObject({
      title: "Session complete",
      timer: "used",
    })
    expect(view.unit).toEqual({
      kind: "summary",
      line: "3 reviews. Next time, Checkpoint 1.",
      confetti: true,
      // The session continues leap-years; its open checkpoint is a target.
      keepGoing: { courseId: LEAP, fromCourse: false },
    })
  })

  it("re-queues a wrong Sure on an exercise version", async () => {
    // Cursor 1: c-tropical-year's second version is its fill-in exercise.
    putLesson(db, LEAP, "leap-rule", { at: at - 3 * 864e5, day: "2026-11-21" })
    putSchedule(db, LEAP, "c-tropical-year", {
      dueDay: DAY,
      lastEventDay: "2026-11-21",
      versionCursor: 1,
    })
    const { id } = await startNewSession({ kind: "reviews_only" })
    const view = await getPlayerUnit(id)
    if (view.unit.kind !== "reviews") throw new Error()
    expect(view.unit.items[0].version).toMatchObject({
      kind: "exercise",
      exercise: { id: "e-tropical-review", type: "fill" },
      briefKey: `${LEAP}/leap-rule`,
    })
    // The brief it points to comes once, without the learner's guesses.
    expect(Object.keys(view.unit.briefs)).toEqual([`${LEAP}/leap-rule`])
    expect(view.unit.briefs[`${LEAP}/leap-rule`].guessPicks).toEqual({})
    await send(id, view, {
      kind: "answer",
      answer: {
        kind: "exercise",
        response: { type: "fill", text: "solar" },
        confidence: "sure",
      },
    })
    const queue = sessionRow(id).reviewQueue as ReviewQueueItem[]
    expect(queue).toHaveLength(2)
    expect(queue[1]).toEqual(queue[0])
    expect(db.select().from(attempt).get()).toMatchObject({
      exerciseId: "e-tropical-review",
      correct: false,
      confidence: "sure",
      grade: "forgot",
    })

    // A reload shows the feedback, and the grown block.
    const reloaded = await getPlayerUnit(id)
    if (reloaded.unit.kind !== "reviews") throw new Error()
    expect(reloaded.unit.items).toHaveLength(2)
    expect(reloaded.unit.answered).toMatchObject({
      answer: {
        kind: "exercise",
        response: { type: "fill", text: "solar" },
        confidence: "sure",
      },
      correct: false,
      confidence: "sure",
      grade: "forgot",
    })

    // The retry is marked as one and leaves the schedule alone.
    const sched = () => db.select().from(conceptSchedule).get()!
    const before = sched()
    await send(id, reloaded, { kind: "answer-next" })
    const retry = await getPlayerUnit(id)
    await send(id, retry, {
      kind: "answer",
      answer: {
        kind: "exercise",
        response: { type: "fill", text: "tropical" },
        confidence: "sure",
      },
    })
    const attempts = db.select().from(attempt).all()
    expect(attempts.map((a) => [a.isRetry, a.correct])).toEqual([
      [false, false],
      [true, true],
    ])
    expect(sched()).toEqual(before)
    // At most once per exercise per session: a wrong retry does not grow it.
    expect(sessionRow(id).reviewQueue).toHaveLength(2)
  })
})

describe("ending and leaving", () => {
  it("× saves drafts and the active time and keeps the position", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const key = recallDraftKey(ENC, "symmetric-ciphers")
    await exitPlayerSession(id, {
      activeMs: 65_000,
      drafts: [{ key, text: "a shared key", updatedAt: 5 }],
    })
    expect(sessionRow(id)).toMatchObject({
      activeMs: 65_000,
      position: reviewsAt(0).session,
      endedAt: at,
    })
    expect(db.select().from(draft).all()).toEqual([
      { key, text: "a shared key", updatedAt: 5 },
    ])
    expect(await digestOf(getPlayerUnit(id))).toMatch(
      /^NEXT_REDIRECT;[a-z]+;\/;/
    )
  })

  it("returns a session started on the course page there", async () => {
    const { id } = await startNewSession({
      kind: "standard",
      courseId: ENC,
      fromCourse: true,
    })
    expect((await getPlayerUnit(id)).returnTo).toBe(`/courses/${ENC}`)
    expect(await exitPlayerSession(id, { activeMs: 0, drafts: [] })).toEqual({
      leaveTo: `/courses/${ENC}`,
    })
    const toCourse = new RegExp(`^NEXT_REDIRECT;[a-z]+;/courses/${ENC};`)
    expect(await digestOf(getPlayerUnit(id))).toMatch(toCourse)
    // Closed by a newer session, mid-block: the same.
    const second = await startNewSession({
      kind: "standard",
      courseId: ENC,
      fromCourse: true,
    })
    vi.setSystemTime(at + 1000)
    await startNewSession({ kind: "standard", courseId: ENC })
    expect(await digestOf(getPlayerUnit(second.id))).toMatch(toCourse)
  })

  it("keeps the starting page for Keep going", async () => {
    const { id } = await startNewSession({
      kind: "standard",
      courseId: ENC,
      fromCourse: true,
    })
    db.update(session)
      .set({ position: { unit: "end", screen: "summary" }, endedAt: at })
      .where(eq(session.id, id))
      .run()
    expect((await getPlayerUnit(id)).unit).toMatchObject({
      kind: "summary",
      keepGoing: { courseId: ENC, fromCourse: true },
    })
  })

  it("× in an unfinished lesson leaves without end screens, to resume there", async () => {
    const lesson = "symmetric-ciphers"
    const position = { step: "recall", phase: "write" } as const
    putLesson(db, ENC, lesson, { at: at - 864e5, position })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    const key = recallDraftKey(ENC, lesson)
    expect(
      await exitPlayerSession(id, {
        activeMs: 65_000,
        drafts: [{ key, text: "a shared key", updatedAt: 5 }],
      })
    ).toEqual({ leaveTo: "/" })
    expect(sessionRow(id)).toMatchObject({
      activeMs: 65_000,
      position: { unit: "lesson", lessonId: lesson },
      endedAt: at,
    })
    expect(await digestOf(getPlayerUnit(id))).toMatch(
      /^NEXT_REDIRECT;[a-z]+;\/;/
    )
    // A late event from the old page changes nothing, and a repeat × only saves.
    expect(await send(id, view, { kind: "read-done" })).toEqual({
      ok: false,
      stale: true,
    })
    expect(
      await exitPlayerSession(id, { activeMs: 90_000, drafts: [] })
    ).toEqual({ leaveTo: "/" })
    expect(sessionRow(id).activeMs).toBe(65_000)

    const next = await startNewSession({ kind: "standard", courseId: ENC })
    const resumed = await getPlayerUnit(next.id)
    expect(resumed.expected.lesson).toEqual(position)
    expect(resumed.unit).toMatchObject({
      kind: "recall-write-tick",
      draft: { text: "a shared key" },
    })
  })

  it("refuses a draft key it does not know", async () => {
    await expect(
      saveDraftText({ key: "other:x", text: "", updatedAt: 1 })
    ).rejects.toThrow(/draft key/)
  })

  it("redirects an ended session to Today once a newer one exists", async () => {
    leapDue()
    const { id: first } = await startNewSession({ kind: "reviews_only" })
    // Still open: the old session is closed by the new one, mid-block.
    vi.setSystemTime(at + 1000)
    await startNewSession({ kind: "reviews_only" })
    expect(await digestOf(getPlayerUnit(first))).toMatch(
      /^NEXT_REDIRECT;[a-z]+;\/;/
    )
    // Its events are stale: the session was closed elsewhere.
    expect(await send(first, { expected: reviewsAt(0) }, rate())).toEqual({
      ok: false,
      stale: true,
    })
  })

  it("breaks a tie between sessions started in the same millisecond", async () => {
    // Nothing is due, so each starts at its summary.
    const { id: first } = await startNewSession({ kind: "reviews_only" })
    const { id: second } = await startNewSession({ kind: "reviews_only" })
    expect(sessionRow(first).startedAt).toBe(sessionRow(second).startedAt)
    expect(await digestOf(getPlayerUnit(first))).toMatch(
      /^NEXT_REDIRECT;[a-z]+;\/;/
    )
    expect((await getPlayerUnit(second)).unit.kind).toBe("summary")
  })

  it("404s an unknown session", async () => {
    expect(await digestOf(getPlayerUnit(randomUUID()))).toBe(
      "NEXT_HTTP_ERROR_FALLBACK;404"
    )
  })
})

describe("Recall, write then tick", () => {
  async function atRecall() {
    putLesson(db, ENC, "symmetric-ciphers", {
      at: at - 864e5,
      position: { step: "recall", phase: "write" },
    })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    return id
  }

  it("loads the lesson, picking up where it stopped", async () => {
    const id = await atRecall()
    const key = recallDraftKey(ENC, "symmetric-ciphers")
    await saveDraftText({ key, text: "keys", updatedAt: 7 })
    const view = await getPlayerUnit(id)
    expect(view.frame).toMatchObject({
      title: "Lesson 1 · Locks with one key",
      subtitle: "How encryption keeps secrets",
      steps: { current: "recall", hasWarmup: false },
    })
    expect(view.expected).toEqual({
      session: { unit: "lesson", lessonId: "symmetric-ciphers" },
      lesson: { step: "recall", phase: "write" },
    })
    expect(view.unit).toMatchObject({
      kind: "recall-write-tick",
      phase: "write",
      pickingUp: true,
      draftKey: key,
      draft: { key, text: "keys", updatedAt: 7 },
    })
    const row = db.select().from(lessonProgress).get()!
    expect(row.lastSessionId).toBe(id)
    // A second load in the same session is not "picking up".
    const again = await getPlayerUnit(id)
    expect(again.unit).toMatchObject({ pickingUp: false })
  })

  it("records the text, then the ticks and the exercise queue", async () => {
    const id = await atRecall()
    const key = recallDraftKey(ENC, "symmetric-ciphers")
    await saveDraftText({ key, text: "keys", updatedAt: 7 })
    const view = await getPlayerUnit(id)
    await send(id, view, { kind: "recall-write", text: "a shared key" })
    let row = db.select().from(lessonProgress).get()!
    expect(row).toMatchObject({
      recallText: "a shared key",
      position: { step: "recall", phase: "tick" },
    })
    expect(db.select().from(draft).all()).toEqual([])

    const tick = await getPlayerUnit(id)
    expect(tick.unitKey).toBe(view.unitKey)
    expect(tick.unit).toMatchObject({ phase: "tick", written: "a shared key" })
    await send(id, tick, {
      kind: "recall-tick",
      ticked: ["c-shared-key", "not-a-concept"],
    })
    row = db.select().from(lessonProgress).get()!
    expect(row.recallTicked).toEqual(["c-shared-key"])
    expect(row.recallQueue).toHaveLength(2)
    expect(row.position).toEqual({
      step: "recall",
      phase: "exercises",
      index: 0,
    })
    const next = await getPlayerUnit(id)
    expect(next.unitKey).not.toBe(view.unitKey)
    expect(next.unit).toMatchObject({
      kind: "recall-exercises",
      index: 0,
      answered: null,
    })
  })

  it("checks the lesson position as well as the session's", async () => {
    const id = await atRecall()
    const view = await getPlayerUnit(id)
    expect(
      await send(
        id,
        {
          expected: {
            session: view.expected.session,
            lesson: { step: "recall", phase: "tick" },
          },
        },
        { kind: "recall-tick", ticked: [] }
      )
    ).toEqual({ ok: false, stale: true })
  })
})

describe("Recall exercises", () => {
  const LESSON = "symmetric-ciphers"
  // Two exercises, as v1.4 selects (FR-003): an mc, then a short answer.
  const QUEUE = ["e-shared-key-recall", "e-kerckhoffs-recall"]

  async function atExercises(index = 0, queue: string[] = QUEUE) {
    putLesson(db, ENC, LESSON, {
      at: at - 864e5,
      position: { step: "recall", phase: "exercises", index },
    })
    db.update(lessonProgress)
      .set({ recallQueue: queue, recallTicked: [] })
      .run()
    db.insert(guessAnswer)
      .values({
        courseId: ENC,
        lessonId: LESSON,
        guessId: "g-caesar",
        optionId: "g-caesar-thousands",
        answeredAt: at,
      })
      .run()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    return id
  }

  const lessonRow = () => db.select().from(lessonProgress).get()!
  const mc = (optionId: string, confidence: "sure" | "not_sure" | "guess") =>
    ({
      kind: "answer",
      answer: {
        kind: "exercise",
        response: { type: "mc", optionId },
        confidence,
      },
    }) as const

  it("shows the queue's exercises with the lesson's brief", async () => {
    const id = await atExercises()
    const key = shortDraftKey(ENC, "e-kerckhoffs-recall")
    await saveDraftText({ key, text: "public study", updatedAt: 9 })
    const view = await getPlayerUnit(id)
    expect(view.frame.steps).toEqual({
      lessonId: LESSON,
      current: "recall",
      hasWarmup: false,
    })
    if (view.unit.kind !== "recall-exercises") throw new Error(view.unit.kind)
    expect(view.unit.items.map((i) => i.exercise.id)).toEqual(QUEUE)
    expect(view.unit.items.map((i) => i.draftKey)).toEqual([undefined, key])
    expect(view.unit.items[0].rendered.options).toBeDefined()
    expect(view.unit.drafts).toEqual({
      [key]: { key, text: "public study", updatedAt: 9 },
    })
    expect(view.unit.briefs[`${ENC}/${LESSON}`].guessPicks).toEqual({
      "g-caesar": "g-caesar-thousands",
    })
    expect(view.unit.pickingUp).toBe(true)
  })

  it("records an answer, re-queues a wrong Sure and moves on", async () => {
    const id = await atExercises()
    const view = await getPlayerUnit(id)
    const eventId = randomUUID()
    expect(
      await send(id, view, mc("e-shared-key-recall-public", "sure"), eventId)
    ).toEqual({ ok: true })
    expect(db.select().from(attempt).get()).toMatchObject({
      id: eventId,
      context: "recall",
      courseId: ENC,
      conceptId: "c-shared-key",
      exerciseId: "e-shared-key-recall",
      correct: false,
      confidence: "sure",
      grade: "forgot",
      isRetry: false,
    })
    const row = lessonRow()
    expect(row.position).toEqual({
      step: "recall",
      phase: "exercises",
      index: 0,
      answered: eventId,
    })
    // The retry goes at the end and does not count toward the two (FR-003).
    expect(row.recallQueue).toEqual([
      "e-shared-key-recall",
      "e-kerckhoffs-recall",
      "e-shared-key-recall",
    ])
    // Recall exercises touch no schedule (R5).
    expect(db.select().from(conceptSchedule).all()).toEqual([])
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: LESSON,
    })

    // A reload shows the feedback instead of asking again.
    const reloaded = await getPlayerUnit(id)
    expect(reloaded.unitKey).toBe(view.unitKey)
    if (reloaded.unit.kind !== "recall-exercises") throw new Error()
    expect(reloaded.unit.items).toHaveLength(3)
    expect(reloaded.unit.answered).toMatchObject({
      attemptId: eventId,
      correct: false,
      confidence: "sure",
    })
    // A second answer to the same item is refused.
    await expect(
      send(id, reloaded, mc("e-shared-key-recall-same", "sure"))
    ).rejects.toThrow()

    await send(id, reloaded, { kind: "answer-next" })
    expect(lessonRow().position).toEqual({
      step: "recall",
      phase: "exercises",
      index: 1,
    })
  })

  const short = (response: Record<string, unknown>) =>
    ({
      kind: "answer",
      answer: { kind: "exercise", response, confidence: null },
    }) as PlayerEvent

  it.each([
    ["not", "none", "forgot"],
    ["partly", "partial", "partly"],
    ["right", "full", "remembered"],
  ] as const)(
    "records a short answer rated %s as %s recall and drops its draft (v1.4 D12)",
    async (rating, selfMark, grade) => {
      const id = await atExercises(1)
      const key = shortDraftKey(ENC, "e-kerckhoffs-recall")
      await saveDraftText({ key, text: "public study", updatedAt: 9 })
      const view = await getPlayerUnit(id)
      await send(
        id,
        view,
        short({ type: "short", text: "public study", rating })
      )
      expect(db.select().from(attempt).get()).toMatchObject({
        context: "recall",
        exerciseId: "e-kerckhoffs-recall",
        response: {
          kind: "exercise",
          response: { type: "short", text: "public study", rating },
          confidence: null,
        },
        correct: null,
        confidence: null,
        selfMark,
        grade,
      })
      expect(db.select().from(draft).all()).toEqual([])
      expect(lessonRow().recallQueue).toEqual(QUEUE)
    }
  )

  it("gives a concept rated Not right a first interval of 1 day (v1.4 D12)", async () => {
    // c-kerckhoffs is ticked, so only the rating can make it not Recalled.
    const id = await atExercises(1)
    db.update(lessonProgress)
      .set({ recallTicked: ["c-shared-key", "c-kerckhoffs", "c-key-length"] })
      .run()
    const view = await getPlayerUnit(id)
    await send(id, view, short({ type: "short", text: "x", rating: "not" }))
    await send(id, await getPlayerUnit(id), { kind: "answer-next" })
    const schedules = new Map(
      db
        .select()
        .from(conceptSchedule)
        .all()
        .map((r) => [r.conceptId, r.intervalDays])
    )
    expect(schedules.get("c-kerckhoffs")).toBe(1)
    expect(schedules.get("c-shared-key")).toBe(2)
  })

  it("refuses a ticked short answer in Recall and writes nothing (v1.4 D12)", async () => {
    const id = await atExercises(1)
    const key = shortDraftKey(ENC, "e-kerckhoffs-recall")
    await saveDraftText({ key, text: "public study", updatedAt: 9 })
    const view = await getPlayerUnit(id)
    const before = {
      lessons: db.select().from(lessonProgress).all(),
      drafts: db.select().from(draft).all(),
    }
    await expect(
      send(
        id,
        view,
        short({ type: "short", text: "public study", ticked: [0] })
      )
    ).rejects.toThrow(/rated, not ticked/)
    expect(db.select().from(attempt).all()).toEqual([])
    expect({
      lessons: db.select().from(lessonProgress).all(),
      drafts: db.select().from(draft).all(),
    }).toEqual(before)
  })

  it("completes the lesson with the last exercise's Next (v1.4 D5)", async () => {
    const id = await atExercises(1, [
      "e-shared-key-recall",
      "e-key-length-recall",
    ])
    const view = await getPlayerUnit(id)
    await expect(send(id, view, { kind: "answer-next" })).rejects.toThrow()
    await send(id, view, {
      kind: "answer",
      answer: {
        kind: "exercise",
        response: { type: "fill", text: " Doubles! " },
        confidence: "not_sure",
      },
    })
    expect(db.select().from(attempt).get()).toMatchObject({
      correct: true,
      grade: "partly",
    })
    const answered = await getPlayerUnit(id)
    const nextId = randomUUID()
    await send(id, answered, { kind: "answer-next" }, nextId)
    expect(lessonRow()).toMatchObject({
      position: { step: "done" },
      completedAt: at,
      completedDay: DAY,
    })
    // Its concepts get their first schedules, and no board's draft is left.
    expect(db.select().from(conceptSchedule).all()).toHaveLength(3)
    const next = await getPlayerUnit(id)
    expect(next.unitKey).toBe(view.unitKey)
    expect(next.unit).toMatchObject({
      kind: "recall-exercises",
      stage: "done",
      complete: { heading: "Lesson 1 complete" },
    })
    expect(next.frame).toMatchObject({ steps: { current: null }, skip: null })

    // The same event again writes nothing; a new one at done is refused.
    const before = {
      lessons: db.select().from(lessonProgress).all(),
      schedules: db.select().from(conceptSchedule).all(),
      sessions: db.select().from(session).all(),
    }
    expect(await send(id, answered, { kind: "answer-next" }, nextId)).toEqual({
      ok: true,
    })
    await expect(send(id, next, { kind: "answer-next" })).rejects.toThrow()
    expect({
      lessons: db.select().from(lessonProgress).all(),
      schedules: db.select().from(conceptSchedule).all(),
      sessions: db.select().from(session).all(),
    }).toEqual(before)
  })

  it.each(["note-stick", "answers-skip"])(
    "refuses %s, which v1.4 removed, and writes nothing (D6)",
    async (kind) => {
      const id = await atExercises(1)
      const view = await getPlayerUnit(id)
      const before = db.select().from(lessonProgress).all()
      await expect(
        send(id, view, { kind, text: "x" } as unknown as PlayerEvent)
      ).rejects.toThrow()
      expect(db.select().from(lessonProgress).all()).toEqual(before)
      expect(db.select().from(answerNote).all()).toEqual([])
    }
  )

  describe("a queue stored with three exercises before v1.4 (D16)", () => {
    const S = "e-shared-key-recall" // mc
    const K = "e-kerckhoffs-recall" // short
    const L = "e-key-length-recall" // fill
    const items = (view: PlayerView) => {
      if (view.unit.kind !== "recall-exercises") throw new Error(view.unit.kind)
      return view.unit.items.map((i) => i.exercise.id)
    }
    const completed = (view: PlayerView) => {
      expect(view.unit).toMatchObject({
        kind: "recall-exercises",
        stage: "done",
        complete: { heading: "Lesson 1 complete" },
      })
      expect(lessonRow()).toMatchObject({
        position: { step: "done" },
        completedAt: at,
        completedDay: DAY,
      })
      expect(db.select().from(conceptSchedule).all()).toHaveLength(3)
    }

    it("at its first exercise asks two", async () => {
      const id = await atExercises(0, [S, K, L])
      const view = await getPlayerUnit(id)
      expect(items(view)).toEqual([S, K])
      expect(view.expected.lesson).toEqual({
        step: "recall",
        phase: "exercises",
        index: 0,
      })
      // The first write stores the trimmed queue with the position.
      await send(id, view, mc("e-shared-key-recall-same", "sure"))
      expect(lessonRow().recallQueue).toEqual([S, K])
      await send(id, await getPlayerUnit(id), { kind: "answer-next" })
      expect(lessonRow().position).toEqual({
        step: "recall",
        phase: "exercises",
        index: 1,
      })
    })

    it("at its second asks that one and ends", async () => {
      const id = await atExercises(1, [S, K, L])
      const view = await getPlayerUnit(id)
      expect(items(view)).toEqual([S, K])
      await send(id, view, short({ type: "short", text: "x", rating: "right" }))
      expect(lessonRow().recallQueue).toEqual([S, K])
      await send(id, await getPlayerUnit(id), { kind: "answer-next" })
      completed(await getPlayerUnit(id))
    })

    it.each([
      ["its third exercise", [S, K, L], 2],
      ["a retry of its third", [S, K, L, L], 3],
      ["the third, with a retry of the first after it", [S, K, L, S], 2],
      ["a retry of the first, after the third", [S, K, L, S], 3],
    ])("at %s completes on open", async (_, queue, index) => {
      const id = await atExercises(index, queue)
      completed(await getPlayerUnit(id))
      // A second open writes nothing.
      const before = db.select().from(lessonProgress).all()
      await getPlayerUnit(id)
      expect(db.select().from(lessonProgress).all()).toEqual(before)
    })

    it("counts an answer already given on the third toward the first intervals", async () => {
      const id = await atExercises(2, [S, K, L])
      db.update(lessonProgress)
        .set({ recallTicked: ["c-shared-key", "c-kerckhoffs", "c-key-length"] })
        .run()
      db.insert(attempt)
        .values({
          id: randomUUID(),
          sessionId: id,
          context: "recall",
          courseId: ENC,
          conceptId: "c-key-length",
          exerciseId: L,
          response: {
            kind: "exercise",
            response: { type: "fill", text: "no" },
            confidence: "sure",
          },
          correct: false,
          confidence: "sure",
          selfMark: null,
          grade: "forgot",
          isRetry: false,
          day: DAY,
          answeredAt: at,
        })
        .run()
      await getPlayerUnit(id)
      const interval = (c: string) =>
        db
          .select()
          .from(conceptSchedule)
          .all()
          .find((r) => r.conceptId === c)?.intervalDays
      expect(interval("c-key-length")).toBe(1)
      expect(interval("c-shared-key")).toBe(2)
    })

    it("with a retry of the first after the third, at the second asks it, then the retry", async () => {
      const id = await atExercises(1, [S, K, L, S])
      const view = await getPlayerUnit(id)
      expect(items(view)).toEqual([S, K, S])
      await send(
        id,
        view,
        short({ type: "short", text: "x", rating: "partly" })
      )
      expect(lessonRow().recallQueue).toEqual([S, K, S])
      await send(id, await getPlayerUnit(id), { kind: "answer-next" })
      expect(lessonRow().position).toEqual({
        step: "recall",
        phase: "exercises",
        index: 2,
      })
      const retry = await getPlayerUnit(id)
      expect(items(retry)).toEqual([S, K, S])
      await send(id, retry, mc("e-shared-key-recall-same", "sure"))
      expect(
        db
          .select()
          .from(attempt)
          .all()
          .find((a) => a.exerciseId === S)
      ).toMatchObject({ isRetry: true })
      await send(id, await getPlayerUnit(id), { kind: "answer-next" })
      completed(await getPlayerUnit(id))
    })

    it("in a session open across the upgrade, stores the trimmed queue with each position", async () => {
      // The lesson was entered in this session before the upgrade, so
      // entering it again writes nothing; the events must store the queue.
      const id = await atExercises(1, [S, K, L, S])
      const answered = randomUUID()
      db.update(lessonProgress)
        .set({
          lastSessionId: id,
          position: { step: "recall", phase: "exercises", index: 1, answered },
        })
        .run()
      db.insert(attempt)
        .values({
          id: answered,
          sessionId: id,
          context: "recall",
          courseId: ENC,
          conceptId: "c-kerckhoffs",
          exerciseId: K,
          response: {
            kind: "exercise",
            response: { type: "short", text: "x", ticked: [0] },
            confidence: null,
          },
          correct: null,
          confidence: null,
          selfMark: "partial",
          grade: "partly",
          isRetry: false,
          day: DAY,
          answeredAt: at,
        })
        .run()
      const view = await getPlayerUnit(id)
      expect(lessonRow().recallQueue).toEqual([S, K, L, S])
      await send(id, view, { kind: "answer-next" })
      expect(lessonRow()).toMatchObject({
        recallQueue: [S, K, S],
        position: { step: "recall", phase: "exercises", index: 2 },
      })
      const retry = await getPlayerUnit(id)
      expect(retry.expected.lesson).toEqual({
        step: "recall",
        phase: "exercises",
        index: 2,
      })
      await send(id, retry, mc("e-shared-key-recall-public", "not_sure"))
      expect(lessonRow().recallQueue).toEqual([S, K, S])
      expect(lessonRow().position).toMatchObject({ index: 2 })
    })

    it.each([
      ["the first", [S, K, S]],
      ["the second", [S, K, K]],
    ])(
      "leaves two exercises with a retry of %s alone, and asks the retry",
      async (_, queue) => {
        const id = await atExercises(2, queue)
        const view = await getPlayerUnit(id)
        expect(items(view)).toEqual(queue)
        expect(view.expected.lesson).toEqual({
          step: "recall",
          phase: "exercises",
          index: 2,
        })
        expect(lessonRow().completedAt).toBeNull()
      }
    )

    it("counts the trimmed queue in the lesson's estimate before it is opened", async () => {
      await atExercises(1, [S, K, L, S])
      const lessons = loadCourseState(db, ENC)!.lessons
      expect(lessons.get(LESSON)?.recallQueue).toEqual([S, K, S])
    })
  })

  it("refuses a response of the wrong type", async () => {
    const id = await atExercises()
    const view = await getPlayerUnit(id)
    await expect(
      send(id, view, {
        kind: "answer",
        answer: {
          kind: "exercise",
          response: { type: "fill", text: "same" },
          confidence: "sure",
        },
      })
    ).rejects.toThrow(/fill response/)
    await expect(send(id, view, rate())).rejects.toThrow(/response/)
    expect(db.select().from(attempt).all()).toEqual([])
  })
})

describe("lesson steps", () => {
  const L1 = "symmetric-ciphers"
  const lessonRow = (lessonId = L1) =>
    db
      .select()
      .from(lessonProgress)
      .all()
      .find((r) => r.lessonId === lessonId)

  it("starts a Ready course at Guess first, then Read, then Recall", async () => {
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    expect(view.frame).toMatchObject({
      title: "Lesson 1 · Locks with one key",
      steps: { current: "guess", hasWarmup: false },
      skip: { lessonId: L1, number: 1 },
    })
    expect(view.unit).toMatchObject({
      kind: "guess",
      index: 0,
      pickingUp: false,
    })
    if (view.unit.kind !== "guess") throw new Error()
    expect(view.unit.guesses.map((g) => g.id)).toEqual([
      "g-caesar",
      "g-open-design",
    ])
    expect(view.unit.guesses[0].options.map((o) => o.id)).toEqual([
      "g-caesar-25",
      "g-caesar-thousands",
      "g-caesar-millions",
    ])

    // An option of another guess is refused.
    await expect(
      send(id, view, { kind: "guess-lock", optionId: "g-open-design-public" })
    ).rejects.toThrow(/not an option/)
    await send(id, view, { kind: "guess-lock", optionId: "g-caesar-millions" })
    expect(lessonRow()!.position).toEqual({ step: "guess", index: 1 })
    const second = await getPlayerUnit(id)
    await send(id, second, {
      kind: "guess-lock",
      optionId: "g-open-design-public",
    })
    expect(db.select().from(guessAnswer).all()).toHaveLength(2)
    expect(lessonRow()!.position).toEqual({ step: "read" })
    expect(db.select().from(shownUpDay).all()).toEqual([{ day: DAY }])

    const read = await getPlayerUnit(id)
    expect(read.frame.steps).toEqual({
      lessonId: L1,
      current: "read",
      hasWarmup: false,
    })
    if (read.unit.kind !== "read") throw new Error(read.unit.kind)
    expect(read.unit.readMinutes).toBeGreaterThan(0)
    expect(read.unit.brief.guessPicks).toEqual({
      "g-caesar": "g-caesar-millions",
      "g-open-design": "g-open-design-public",
    })
    expect(read.unit.beyond.simplified.map((e) => e.id)).toContain("s-xor-only")
    await send(id, read, { kind: "read-done" })
    expect(lessonRow()!.position).toEqual({ step: "recall", phase: "write" })
    expect(sessionRow(id).position).toEqual({ unit: "lesson", lessonId: L1 })
  })

  it("warms up from the lesson last completed, without touching reviews", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, day: "2026-11-23" })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    expect(view.frame).toMatchObject({
      title: "Lesson 2 · Fingerprints for data",
      steps: { current: "warmup", hasWarmup: true },
    })
    expect(view.unit).toMatchObject({
      kind: "warmup",
      sourceNumber: 1,
      index: 0,
    })
    if (view.unit.kind !== "warmup") throw new Error()
    expect(view.unit.prompts).toHaveLength(3)
    for (let i = 0; i < 3; i++) {
      await send(
        id,
        {
          expected: {
            session: { unit: "lesson", lessonId: "hash-functions" },
            lesson: { step: "warmup", index: i },
          },
        },
        { kind: "warmup-next" }
      )
    }
    expect(lessonRow("hash-functions")!.position).toEqual({
      step: "guess",
      index: 0,
    })
    // Three warm-up rows and nothing else: no review, no schedule (v1.3 D1).
    expect(
      db
        .select()
        .from(attempt)
        .all()
        .map((r) => r.context)
    ).toEqual(["warmup", "warmup", "warmup"])
    expect(db.select().from(conceptSchedule).all()).toEqual([])
  })

  it("asks before Recall when the budget has no room for it, and ends on Stop for today", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    // No answer: the server asks and nothing moves (v1.3 D28).
    expect(
      await send(id, view, { kind: "read-done" }, randomUUID(), 14 * 60_000)
    ).toMatchObject({ ok: false, ask: { activeMs: 14 * 60_000 } })
    expect(lessonRow()!.position).toEqual({ step: "read" })
    expect(sessionRow(id).endedAt).toBeNull()
    await send(
      id,
      view,
      { kind: "read-done", recall: "stop" },
      randomUUID(),
      14 * 60_000
    )
    // The lesson moved on, so the next session resumes at Recall.
    expect(lessonRow()!.position).toEqual({ step: "recall", phase: "write" })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
  })

  async function atAnswers(index = 0) {
    putLesson(db, ENC, L1, {
      at: at - 864e5,
      position: { step: "answers", index },
    })
    db.update(lessonProgress)
      .set({
        recallTicked: ["c-shared-key", "c-kerckhoffs"],
        recallQueue: ["e-kerckhoffs-recall", "e-key-length-recall"],
      })
      .run()
    // c-kerckhoffs was ticked, but its Recall exercise was forgotten.
    db.insert(attempt)
      .values({
        id: randomUUID(),
        sessionId: randomUUID(),
        context: "recall",
        courseId: ENC,
        conceptId: "c-kerckhoffs",
        exerciseId: "e-kerckhoffs-recall",
        response: null,
        correct: false,
        confidence: "sure",
        selfMark: null,
        grade: "forgot",
        isRetry: false,
        day: "2026-11-23",
        answeredAt: at - 864e5,
      })
      .run()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    return id
  }

  /** The learner's rows a second open must leave alone. */
  const learnerRows = () => ({
    lessons: db.select().from(lessonProgress).all(),
    schedules: db.select().from(conceptSchedule).all(),
    notes: db.select().from(answerNote).all(),
    drafts: db.select().from(draft).all(),
  })

  it("completes a lesson saved at Add to your answers when it opens (v1.4 D7)", async () => {
    const id = await atAnswers(1)
    // A note stuck before the upgrade.
    db.insert(answerNote)
      .values({
        id: "n-old",
        courseId: ENC,
        keyQuestionId: "q2",
        lessonId: L1,
        text: "one shared key",
        createdAt: at - 864e5,
        updatedAt: at - 864e5,
      })
      .run()
    const done = await getPlayerUnit(id)
    expect(lessonRow()).toMatchObject({
      position: { step: "done" },
      completedAt: at,
      completedDay: DAY,
    })
    // Recalled concepts wait 2 days, the rest 1 (R2).
    const sched = db.select().from(conceptSchedule).all()
    expect(
      Object.fromEntries(sched.map((r) => [r.conceptId, r.dueDay]))
    ).toEqual({
      "c-shared-key": "2026-11-26",
      "c-kerckhoffs": "2026-11-25",
      "c-key-length": "2026-11-25",
    })
    expect(done.frame).toMatchObject({ steps: { current: null }, skip: null })
    if (done.unit.kind !== "recall-exercises") throw new Error()
    // The line is worked out after the completion: Lesson 2 is next.
    expect(done.unit.complete).toEqual({
      heading: "Lesson 1 complete",
      line: "Next, Lesson 2: How can you tell that a file you downloaded is exactly the one its author published?",
    })
    // The first open's view is built from the course after the completion:
    // an open right after it shows the same, and Syllabus already counts it.
    expect(await getPlayerUnit(id)).toEqual(done)
    const syllabus = await getSyllabusView(ENC)
    expect(syllabus.completed).toBe("1 of 4 completed")
    expect(
      syllabus.modules[0].lessons.map((l) => [l.number, l.statusLabel])
    ).toEqual([
      [1, "Completed"],
      [2, "Not started"],
    ])

    // A second open, later, writes nothing.
    const rows = learnerRows()
    at = setNow(`${DAY}T12:05:00Z`)
    await getPlayerUnit(id)
    expect(learnerRows()).toEqual(rows)
    expect(db.select().from(answerNote).all()).toMatchObject([
      { id: "n-old", lessonId: L1 },
    ])

    await send(id, done, { kind: "continue" })
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: "hash-functions",
    })
  })

  it("completes it once when two opens run together", async () => {
    const id = await atAnswers(0)
    await Promise.all([getPlayerUnit(id), getPlayerUnit(id)])
    expect(lessonRow()!.completedAt).toBe(at)
    expect(db.select().from(conceptSchedule).all()).toHaveLength(3)
  })

  it("Today and Syllabus read such a lesson without completing it", async () => {
    await atAnswers(0)
    const rows = learnerRows()
    const today = JSON.stringify(await getTodayView())
    const syllabus = await getSyllabusView(ENC)
    expect(learnerRows()).toEqual(rows)
    // Named with no step, and still In progress until it opens (D7).
    expect(today).not.toContain("Add to your answers")
    expect(JSON.stringify(syllabus)).toContain("In progress")
    expect(JSON.stringify(syllabus)).not.toContain("In progress · at")
  })

  it("a session saved in its reviews goes on to such a lesson after them", async () => {
    putLesson(db, ENC, L1, {
      at: at - 864e5,
      position: { step: "answers", index: 0 },
    })
    putSchedule(db, ENC, "c-shared-key", {
      dueDay: DAY,
      lastEventDay: "2026-11-21",
    })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    expect(sessionRow(id).position).toMatchObject({ unit: "reviews" })
    const reviews = await getPlayerUnit(id)
    await send(id, reviews, rate())
    await send(id, await getPlayerUnit(id), { kind: "answer-next" })
    expect(sessionRow(id).position).toEqual({ unit: "lesson", lessonId: L1 })
    const done = await getPlayerUnit(id)
    expect(done.unit).toMatchObject({
      kind: "recall-exercises",
      complete: { heading: "Lesson 1 complete" },
    })
    expect(lessonRow()!.completedAt).toBe(at)
  })

  it("turns the lesson's unsent board drafts into notes (v1.4 D8)", async () => {
    const id = await atAnswers(0)
    // One character is two UTF-16 units: at the limit it is left out whole.
    const long = "a".repeat(NOTE_MAX_CHARS - 1) + "😀"
    db.insert(draft)
      .values([
        { key: noteDraftKey(ENC, L1, "q2"), text: "  keys  ", updatedAt: 5 },
        { key: noteDraftKey(ENC, L1, "q1"), text: long, updatedAt: 7 },
        // A key question the lesson does not have: dropped, as a blank one.
        { key: noteDraftKey(ENC, L1, "q3"), text: "gone", updatedAt: 8 },
        {
          key: noteDraftKey(ENC, "hash-functions", "q1"),
          text: "other lesson",
          updatedAt: 9,
        },
      ])
      .run()
    db.insert(draft)
      .values({ key: noteDraftKey(ENC, L1, "q4"), text: "   ", updatedAt: 6 })
      .run()
    await getPlayerUnit(id)
    const notes = db.select().from(answerNote).all()
    expect(
      notes.map(({ keyQuestionId, lessonId, text, createdAt, updatedAt }) => ({
        keyQuestionId,
        lessonId,
        text,
        createdAt,
        updatedAt,
      }))
    ).toEqual([
      {
        keyQuestionId: "q2",
        lessonId: L1,
        text: "keys",
        createdAt: 5,
        updatedAt: 5,
      },
      {
        keyQuestionId: "q1",
        lessonId: L1,
        text: "a".repeat(NOTE_MAX_CHARS - 1),
        createdAt: 7,
        updatedAt: 7,
      },
    ])
    // Every board draft of the lesson is gone; another lesson's stays.
    expect(
      db
        .select()
        .from(draft)
        .all()
        .map((d) => d.key)
    ).toEqual([noteDraftKey(ENC, "hash-functions", "q1")])
  })

  it("leaves everything as it was when the completion fails", async () => {
    const id = await atAnswers(0)
    db.insert(draft)
      .values({ key: noteDraftKey(ENC, L1, "q2"), text: "keys", updatedAt: 5 })
      .run()
    db.run(
      sql`CREATE TRIGGER t_fail BEFORE INSERT ON answer_note BEGIN SELECT RAISE(ABORT, 'injected'); END`
    )
    const rows = learnerRows()
    await expect(getPlayerUnit(id)).rejects.toThrow(/injected/)
    expect(learnerRows()).toEqual(rows)
    expect(lessonRow()).toMatchObject({
      position: { step: "answers", index: 0 },
      completedAt: null,
    })
  })

  it("skips from the player and undoes it", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    const skipId = randomUUID()
    expect(await send(id, view, { kind: "skip-lesson" }, skipId)).toEqual({
      ok: true,
    })
    expect(lessonRow()).toMatchObject({
      skipped: true,
      lastSessionId: id,
      position: { step: "read" },
    })
    // The next target, never the lesson it just skipped (§7.6).
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: "hash-functions",
    })
    expect(db.select().from(shownUpDay).all()).toEqual([{ day: DAY }])
    // The next lesson loads, which gives it a row in this session.
    await getPlayerUnit(id)
    expect(lessonRow("hash-functions")).toMatchObject({ lastSessionId: id })

    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(lessonRow()).toMatchObject({
      skipped: false,
      position: { step: "read" },
    })
    expect(sessionRow(id).position).toEqual({ unit: "lesson", lessonId: L1 })
    // Nothing was done in the lesson the skip moved to: it is untouched again.
    expect(lessonRow("hash-functions")).toBeUndefined()
    // Nothing left to undo.
    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({
      ok: false,
      stale: true,
    })
  })

  it("undo puts back a lesson the skip moved to as it was", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    // Lesson 2 was skipped from the Syllabus before it was ever started.
    db.insert(lessonProgress)
      .values({
        courseId: ENC,
        lessonId: "hash-functions",
        skipped: true,
        position: null,
        updatedAt: at - 864e5,
      })
      .run()
    // Lesson 3 was entered in an earlier session and left at its start.
    putLesson(db, ENC, "key-exchange", {
      at: at - 2 * 864e5,
      position: { step: "guess", index: 0 },
      lastSessionId: "earlier",
    })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const skipId = randomUUID()
    await send(id, await getPlayerUnit(id), { kind: "skip-lesson" }, skipId)
    // Lesson 3 is next: Lesson 2 is Skipped, so it waits (§7.6).
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: "key-exchange",
    })
    await getPlayerUnit(id)
    expect(lessonRow("key-exchange")).toMatchObject({ lastSessionId: id })

    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(lessonRow("key-exchange")).toMatchObject({
      lastSessionId: "earlier",
      position: { step: "guess", index: 0 },
      updatedAt: at - 2 * 864e5,
    })
    expect(lessonRow("hash-functions")).toMatchObject({
      skipped: true,
      position: null,
    })
    expect(sessionRow(id).skipUndo).toBeNull()
  })

  it("undo leaves the next lesson alone when it changed elsewhere", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const skipId = randomUUID()
    await send(id, await getPlayerUnit(id), { kind: "skip-lesson" }, skipId)
    await getPlayerUnit(id)
    // Another tab skips Lesson 2 from the Syllabus.
    db.update(lessonProgress)
      .set({ skipped: true })
      .where(eq(lessonProgress.lessonId, "hash-functions"))
      .run()
    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(lessonRow("hash-functions")).toMatchObject({ skipped: true })
  })

  it("undo restores a Syllabus-skipped lesson the skip moved to", async () => {
    // Every other lesson is Skipped, so the first of them, Lesson 2, is
    // next (§7.6).
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    for (const l of ["hash-functions", "key-exchange", "signatures"])
      db.insert(lessonProgress)
        .values({
          courseId: ENC,
          lessonId: l,
          skipped: true,
          position: null,
          updatedAt: at - 864e5,
        })
        .run()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const skipId = randomUUID()
    await send(id, await getPlayerUnit(id), { kind: "skip-lesson" }, skipId)
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: "hash-functions",
    })
    await getPlayerUnit(id)
    expect(lessonRow("hash-functions")!.skipped).toBe(false)

    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(lessonRow("hash-functions")).toMatchObject({
      skipped: true,
      position: null,
      lastSessionId: null,
    })
  })

  it("undo keeps a lesson the skip moved to once it was worked on", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const skipId = randomUUID()
    await send(id, await getPlayerUnit(id), { kind: "skip-lesson" }, skipId)
    await send(id, await getPlayerUnit(id), {
      kind: "guess-lock",
      optionId: "g-hash-length-same",
    })
    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(lessonRow("hash-functions")!.position).toEqual({
      step: "guess",
      index: 1,
    })
  })

  it("undo keeps a Skipped lesson saved at Add to your answers completed once the skip loaded it (v1.4 D7)", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    // Lesson 2 was left at Add to your answers before v1.4, then skipped
    // from the Syllabus; every later lesson is Skipped too, so it is next.
    putLesson(db, ENC, "hash-functions", {
      at: at - 2 * 864e5,
      position: { step: "answers", index: 0 },
      skipped: true,
      lastSessionId: "earlier",
    })
    for (const l of ["key-exchange", "signatures"])
      db.insert(lessonProgress)
        .values({
          courseId: ENC,
          lessonId: l,
          skipped: true,
          position: null,
          updatedAt: at - 864e5,
        })
        .run()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const skipId = randomUUID()
    await send(id, await getPlayerUnit(id), { kind: "skip-lesson" }, skipId)
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: "hash-functions",
    })
    // Loading it completes it in the same step (D7), so undo has nothing
    // of it to put back: it stays Completed and is not Skipped again.
    const done = await getPlayerUnit(id)
    expect(done.unit).toMatchObject({
      kind: "recall-exercises",
      complete: { heading: "Lesson 2 complete" },
    })
    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(lessonRow("hash-functions")).toMatchObject({
      skipped: false,
      completedAt: at,
      position: { step: "done" },
    })
    expect(lessonRow()).toMatchObject({
      skipped: false,
      position: { step: "read" },
    })
  })

  it("undo reopens a session the skip ended", async () => {
    // The course's only other lessons are done, so nothing is left.
    for (const l of ["hash-functions", "key-exchange", "signatures"])
      putLesson(db, ENC, l, { at: at - 864e5, day: "2026-11-23" })
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "full_lesson", courseId: ENC })
    const view = await getPlayerUnit(id)
    const skipId = randomUUID()
    await send(id, view, { kind: "skip-lesson" }, skipId)
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({ ok: true })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "lesson", lessonId: L1 },
      endedAt: null,
    })
  })

  it("undo does not reopen a session ended with ×", async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const skipId = randomUUID()
    await send(id, await getPlayerUnit(id), { kind: "skip-lesson" }, skipId)
    await exitPlayerSession(id, { activeMs: 2000, drafts: [] })
    expect(await undoPlayerSkip(id, L1, skipId)).toEqual({
      ok: false,
      stale: true,
    })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "lesson", lessonId: "hash-functions" },
      endedAt: at,
    })
    expect(lessonRow()!.skipped).toBe(true)
  })

  it("refuses a new board draft (v1.4 D6)", async () => {
    await expect(
      saveDraftText({
        key: noteDraftKey(ENC, L1, "q1"),
        text: "x",
        updatedAt: 1,
      })
    ).rejects.toThrow(/draft/)
    expect(db.select().from(draft).all()).toEqual([])
  })

  it("refuses to skip a lesson that is done", async () => {
    const id = await atAnswers(1)
    const done = await getPlayerUnit(id)
    await expect(send(id, done, { kind: "skip-lesson" })).rejects.toThrow(
      /done/
    )
  })
})

describe("after the review block, and Continue", () => {
  /** Answers every review in the block, the last with `lastActiveMs`. */
  async function answerAll(id: string, lastActiveMs = 1000) {
    const n = (sessionRow(id).reviewQueue as ReviewQueueItem[]).length
    for (let i = 0; i < n; i++) {
      const eventId = randomUUID()
      await send(id, { expected: reviewsAt(i) }, rate(), eventId)
      await send(
        id,
        { expected: reviewsAt(i, eventId) },
        { kind: "answer-next" },
        randomUUID(),
        i === n - 1 ? lastActiveMs : 1000
      )
    }
  }

  function encAtRecall() {
    putLesson(db, ENC, "symmetric-ciphers", {
      at: at - 864e5,
      position: { step: "recall", phase: "write" },
    })
  }

  it("moves on to the lesson target when the budget allows", async () => {
    leapDue()
    encAtRecall()
    const { id } = await startNewSession({ kind: "standard" })
    expect(sessionRow(id).courseId).toBe(ENC)
    await answerAll(id)
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "lesson", lessonId: "symmetric-ciphers" },
      endedAt: null,
    })
    const view = await getPlayerUnit(id)
    expect(view.unit).toMatchObject({ kind: "recall-write-tick" })
  })

  it("ends the session when the budget has run out", async () => {
    leapDue()
    encAtRecall()
    const { id } = await startNewSession({ kind: "standard" })
    await answerAll(id, 15 * 60_000)
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      activeMs: 15 * 60_000,
      endedAt: at,
    })
  })

  it("gives a checkpoint target its queue", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    await answerAll(id)
    const row = sessionRow(id)
    expect(row.position).toMatchObject({ unit: "checkpoint", index: 0 })
    expect(row.checkpointQueue).toEqual([
      "x-leap-2100",
      "x-leap-drift",
      "x-leap-julian",
      "x-leap-why",
    ])
    expect((await getPlayerUnit(id)).frame).toMatchObject({
      title: "Checkpoint 1",
      tag: "open",
    })
  })

  function insertSession(position: SessionRowPosition, ended: boolean) {
    const id = randomUUID()
    db.insert(session)
      .values({
        id,
        kind: "standard",
        minutes: 15,
        courseId: ENC,
        reviewQueue: [],
        checkpointQueue: null,
        position,
        lastEventId: null,
        activeMs: 0,
        startedAt: at - 60_000,
        endedAt: ended ? at - 1000 : null,
      })
      .run()
    return id
  }

  it("Continue on course complete goes to the summary", async () => {
    const id = insertSession({ unit: "end", screen: "course-complete" }, true)
    const expected = {
      session: { unit: "end", screen: "course-complete" },
      lesson: null,
    } as const
    expect(await send(id, { expected }, { kind: "continue" })).toEqual({
      ok: true,
    })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at - 1000,
    })
    // Continue is not a progress event.
    expect(db.select().from(shownUpDay).all()).toEqual([])
  })

  it("Continue after a completed lesson takes the next target", async () => {
    putLesson(db, ENC, "symmetric-ciphers", { at: at - 1000, day: DAY })
    const id = insertSession(
      { unit: "lesson", lessonId: "symmetric-ciphers" },
      false
    )
    const expected = {
      session: { unit: "lesson", lessonId: "symmetric-ciphers" },
      lesson: { step: "done" },
    } as const
    expect(await send(id, { expected }, { kind: "continue" })).toEqual({
      ok: true,
    })
    expect(sessionRow(id).position).toEqual({
      unit: "lesson",
      lessonId: "hash-functions",
    })
  })

  it("refuses Continue before the lesson is done", async () => {
    encAtRecall()
    const id = insertSession(
      { unit: "lesson", lessonId: "symmetric-ciphers" },
      false
    )
    const expected = {
      session: { unit: "lesson", lessonId: "symmetric-ciphers" },
      lesson: { step: "recall", phase: "write" },
    } as const
    await expect(send(id, { expected }, { kind: "continue" })).rejects.toThrow(
      /not done/
    )
  })
})

describe("a checkpoint", () => {
  /** The leap-years lesson done three days ago; nothing due today. */
  function leapDone() {
    putLesson(db, LEAP, "leap-rule", { at: at - 3 * 864e5, day: "2026-11-21" })
    for (const id of LEAP_CONCEPTS)
      putSchedule(db, LEAP, id, {
        dueDay: "2026-11-26",
        lastEventDay: "2026-11-21",
        intervalDays: 5,
      })
  }

  const cpAt = (index: number, answered?: string): ExpectedPosition => ({
    session: answered
      ? { unit: "checkpoint", moduleId: "the-rule", index, answered }
      : { unit: "checkpoint", moduleId: "the-rule", index },
    lesson: null,
  })

  const exercise = (
    response: Record<string, unknown>,
    confidence: "sure" | "not_sure" | "guess" | null = "sure"
  ) =>
    ({
      kind: "answer",
      answer: { kind: "exercise", response, confidence },
    }) as PlayerEvent

  /** Answers the item at `index`, then Next. */
  async function answerAt(
    id: string,
    index: number,
    event: PlayerEvent,
    activeMs = 1000
  ) {
    const eventId = randomUUID()
    expect(await send(id, { expected: cpAt(index) }, event, eventId)).toEqual({
      ok: true,
    })
    expect(
      await send(
        id,
        { expected: cpAt(index, eventId) },
        { kind: "answer-next" },
        randomUUID(),
        activeMs
      )
    ).toEqual({ ok: true })
  }

  it("shows the queue's exercises with their briefs", async () => {
    leapDone()
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    const view = await getPlayerUnit(id)
    expect(view.frame).toMatchObject({
      title: "Checkpoint 1",
      subtitle: "Why leap years exist",
      tag: "open",
    })
    if (view.unit.kind !== "checkpoint") throw new Error("not a checkpoint")
    expect(view.unit).toMatchObject({
      lessons: "Lesson 1",
      total: 4,
      index: 0,
      answered: null,
      result: null,
    })
    expect(view.unit.items.map((i) => i.exercise.id)).toEqual([
      "x-leap-2100",
      "x-leap-drift",
      "x-leap-julian",
      "x-leap-why",
    ])
    expect(view.unit.items[3]!.draftKey).toBe(shortDraftKey(LEAP, "x-leap-why"))
    expect(Object.keys(view.unit.briefs)).toEqual([`${LEAP}/leap-rule`])
  })

  it("records answers as review events, re-queues a wrong Sure, then shows mastery", async () => {
    leapDone()
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    await saveDraftText({
      key: shortDraftKey(LEAP, "x-leap-why"),
      text: "drift",
      updatedAt: at,
    })

    await answerAt(id, 0, exercise({ type: "fill", text: "2400" }))
    const greg = db
      .select()
      .from(conceptSchedule)
      .all()
      .find((r) => r.conceptId === "c-gregorian-rule")!
    expect(greg).toMatchObject({
      laterDayReviews: 1,
      lastEventDay: DAY,
      lastGrade: "remembered",
      versionCursor: 0,
    })

    // A wrong Sure comes back at the end of the queue.
    await answerAt(
      id,
      1,
      exercise({ type: "mc", optionId: "x-leap-drift-100" })
    )
    expect(sessionRow(id).checkpointQueue).toEqual([
      "x-leap-2100",
      "x-leap-drift",
      "x-leap-julian",
      "x-leap-why",
      "x-leap-drift",
    ])
    await answerAt(
      id,
      2,
      exercise({ type: "scenario", optionId: "x-leap-julian-drop" })
    )
    // A rating is only a Recall short answer's: refused here, and nothing
    // is written (v1.4 D12).
    const attemptsBefore = db.select().from(attempt).all()
    await expect(
      send(
        id,
        { expected: cpAt(3) },
        exercise({ type: "short", text: "drift", rating: "right" }, null)
      )
    ).rejects.toThrow(/ticked, not rated/)
    expect(db.select().from(attempt).all()).toEqual(attemptsBefore)
    await answerAt(
      id,
      3,
      exercise({ type: "short", text: "drift", ticked: [0, 1] }, null)
    )
    expect(db.select().from(draft).all()).toEqual([])
    await answerAt(id, 4, exercise({ type: "mc", optionId: "x-leap-drift-97" }))

    const attempts = db
      .select()
      .from(attempt)
      .all()
      .filter((a) => a.context === "checkpoint")
    expect(attempts.map((a) => [a.exerciseId, a.isRetry])).toEqual([
      ["x-leap-2100", false],
      ["x-leap-drift", false],
      ["x-leap-julian", false],
      ["x-leap-why", false],
      ["x-leap-drift", true],
    ])

    // The mastery summary: the retry does not count toward the score.
    const view = await getPlayerUnit(id)
    expect(view.frame.tag).toBe("done")
    if (view.unit.kind !== "checkpoint") throw new Error("not a checkpoint")
    expect(view.unit.index).toBe(5)
    const result = view.unit.result
    expect(result).toMatchObject({
      heading: "Module 1 checkpoint",
      score: "3 of 4 right",
      nextLine:
        "The idea behind the one you missed comes back in your reviews.",
    })
    // Every exercise listed once, the retry not a row, the miss first in its group.
    const rows = result!.groups.flatMap((g) => g.rows)
    expect(rows.map((r) => r.exerciseId).sort()).toEqual([
      "x-leap-2100",
      "x-leap-drift",
      "x-leap-julian",
      "x-leap-why",
    ])
    expect(rows.filter((r) => !r.right)).toHaveLength(1)
    expect(rows.find((r) => !r.right)!.answer).not.toBeNull()
    for (const g of result!.groups) {
      const firstRight = g.rows.findIndex((r) => r.right)
      expect(g.rows.slice(firstRight < 0 ? g.rows.length : firstRight)).toEqual(
        g.rows.filter((r) => r.right)
      )
    }

    // Continue: the course is now Complete, so course complete first.
    expect(await send(id, { expected: cpAt(5) }, { kind: "continue" })).toEqual(
      { ok: true }
    )
    expect(sessionRow(id).position).toEqual({
      unit: "end",
      screen: "course-complete",
    })
    expect(sessionRow(id).endedAt).toBe(at)
    db.insert(answerNote)
      .values({
        id: randomUUID(),
        courseId: LEAP,
        keyQuestionId: "q2",
        lessonId: "leap-rule",
        text: "the 400 rule",
        createdAt: at,
        updatedAt: at,
      })
      .run()
    const done = await getPlayerUnit(id)
    expect(done.frame).toMatchObject({
      title: "Why leap years exist",
      tag: "complete",
      timer: "none",
    })
    expect(done.unit).toEqual({
      kind: "course-complete",
      line: "1 lesson · 1 checkpoint · reviews continue for all 3 concepts",
      exited: false,
      keyQuestions: [
        expect.objectContaining({ id: "q1", notes: "0 notes" }),
        expect.objectContaining({ id: "q2", notes: "1 note" }),
        expect.objectContaining({ id: "q3", notes: "0 notes" }),
      ],
    })
  })

  it("× that completes the course shows that screen, and never the summary", async () => {
    leapDone()
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    for (const [i, item] of [
      exercise({ type: "fill", text: "2400" }),
      exercise({ type: "mc", optionId: "x-leap-drift-97" }),
      exercise({ type: "scenario", optionId: "x-leap-julian-drop" }),
      exercise({ type: "short", text: "drift", ticked: [0, 1] }, null),
    ].entries())
      await answerAt(id, i, item)
    // At the mastery summary, before **Continue**.
    expect(await exitPlayerSession(id, { activeMs: 1000, drafts: [] })).toEqual(
      { leaveTo: null }
    )
    expect(sessionRow(id).position).toEqual({
      unit: "end",
      screen: "course-complete",
    })
    expect((await getPlayerUnit(id)).unit).toMatchObject({
      kind: "course-complete",
      exited: true,
    })
  })

  it("leaves a checkpoint taken the day its lesson was done unreviewed", async () => {
    putLesson(db, LEAP, "leap-rule", { at: at - 1000, day: DAY })
    for (const id of LEAP_CONCEPTS)
      putSchedule(db, LEAP, id, { dueDay: "2026-11-26", lastEventDay: DAY })
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    await answerAt(id, 0, exercise({ type: "fill", text: "2400" }))
    expect(
      db
        .select()
        .from(conceptSchedule)
        .all()
        .map((r) => r.laterDayReviews)
    ).toEqual([0, 0, 0])
  })

  it("budget-end ends the session only when the server agrees", async () => {
    leapDone()
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    await answerAt(id, 0, exercise({ type: "fill", text: "2400" }))
    // Time left for the next exercise: it stays.
    expect(
      await send(id, { expected: cpAt(1) }, { kind: "budget-end" })
    ).toEqual({ ok: true })
    expect(sessionRow(id).position).toMatchObject({ index: 1 })
    expect(
      await send(
        id,
        { expected: cpAt(1) },
        { kind: "budget-end" },
        randomUUID(),
        15 * 60_000
      )
    ).toEqual({ ok: true })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
    const view = await getPlayerUnit(id)
    expect(view.unit).toMatchObject({
      kind: "summary",
      line: "1 exercise of Checkpoint 1. Next time, Checkpoint 1.",
      // A checkpoint left unfinished is not celebrated (v1.3 D34).
      confetti: false,
    })
  })

  it("resumes with only the unanswered exercises in a later session", async () => {
    leapDone()
    const first = await startNewSession({ kind: "standard", courseId: LEAP })
    await answerAt(first.id, 0, exercise({ type: "fill", text: "2400" }))
    await exitPlayerSession(first.id, { activeMs: 1000, drafts: [] })
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    expect(sessionRow(id).checkpointQueue).toEqual([
      "x-leap-drift",
      "x-leap-julian",
      "x-leap-why",
    ])
    const view = await getPlayerUnit(id)
    expect(view.unit).toMatchObject({ kind: "checkpoint", total: 4, index: 0 })
  })

  it("shows the summary for course complete when the course is gone", async () => {
    const id = randomUUID()
    db.insert(session)
      .values({
        id,
        kind: "standard",
        minutes: 15,
        courseId: "no-such-course",
        reviewQueue: [],
        checkpointQueue: null,
        position: { unit: "end", screen: "course-complete" },
        lastEventId: null,
        activeMs: 0,
        startedAt: at - 60_000,
        endedAt: at - 1000,
      })
      .run()
    const view = await getPlayerUnit(id)
    expect(view.frame.title).toBe("Session complete")
    expect(view.unit.kind).toBe("summary")
  })

  it("refuses Next before an answer and Continue before the end", async () => {
    leapDone()
    const { id } = await startNewSession({ kind: "standard", courseId: LEAP })
    await expect(
      send(id, { expected: cpAt(0) }, { kind: "answer-next" })
    ).rejects.toThrow(/not answered/)
    await expect(
      send(id, { expected: cpAt(0) }, { kind: "continue" })
    ).rejects.toThrow(/not over/)
  })
})

describe("requireLearner refusals", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["getPlayerUnit", () => getPlayerUnit(randomUUID())],
    [
      "applyPlayerEvent",
      () =>
        applyPlayerEvent(randomUUID(), {
          id: randomUUID(),
          expected: reviewsAt(0),
          activeMs: 0,
          event: { kind: "answer-next" },
        }),
    ],
    [
      "exitPlayerSession",
      () => exitPlayerSession(randomUUID(), { activeMs: 0, drafts: [] }),
    ],
    [
      "saveDraftText",
      () => saveDraftText({ key: "recall:a:b", text: "", updatedAt: 0 }),
    ],
  ])("%s redirects to /unlock", async (_, call) => {
    lockGate()
    expect(await digestOf(call())).toMatch(/^NEXT_REDIRECT;[a-z]+;\/unlock;/)
  })
})

describe("v1.3 storage: warm-ups and typed answers (T001)", () => {
  const L1 = "symmetric-ciphers"
  const L2 = "hash-functions"
  const L1_CONCEPTS = ["c-shared-key", "c-kerckhoffs", "c-key-length"]
  const warmupAt = (index: number): ExpectedPosition => ({
    session: { unit: "lesson", lessonId: L2 },
    lesson: { step: "warmup", index },
  })
  const warmups = () =>
    db
      .select()
      .from(attempt)
      .all()
      .filter((a) => a.context === "warmup")
  const draftRows = () => db.select().from(draft).all()
  const lessonRowOf = (lessonId: string) =>
    db
      .select()
      .from(lessonProgress)
      .all()
      .find((r) => r.lessonId === lessonId)
  const draftAt = (key: string, text = "typed so far") =>
    saveDraftText({ key, text, updatedAt: at })

  /** A session on `ENC` that starts at Lesson 2's warm-up. */
  async function startWarmup() {
    putLesson(db, ENC, L1, { at: at - 864e5, day: "2026-11-23" })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(id) // loading puts the lesson at its first step
    return id
  }

  /** The summary's inputs, as the end screen reads them. */
  const summaryOf = (id: string) => {
    const cp = loadCourseState(db, ENC)!
    return sessionWork({
      session: { id, startedAt: sessionRow(id).startedAt, endedAt: null },
      cp,
      attempts: db.select().from(attempt).all(),
    })
  }

  it("a three-prompt warm-up writes three warmup attempts and changes nothing else", async () => {
    const id = await startWarmup()
    const schedulesBefore = db.select().from(conceptSchedule).all()
    const workBefore = summaryOf(id)
    const typed = [undefined, "  a shared key  ", "   "]
    for (let i = 0; i < 3; i++)
      await send(
        id,
        { expected: warmupAt(i) },
        { kind: "warmup-next", ...(typed[i] ? { typed: typed[i] } : {}) }
      )

    const rows = warmups()
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => r.response)).toEqual([
      { lesson: L2, prompt: 0 },
      { lesson: L2, prompt: 1, typed: "a shared key" },
      { lesson: L2, prompt: 2 },
    ])
    expect(rows.map((r) => r.conceptId)).toEqual(L1_CONCEPTS)
    for (const r of rows)
      expect(r).toMatchObject({
        sessionId: id,
        courseId: ENC,
        exerciseId: null,
        grade: null,
        correct: null,
        confidence: null,
        selfMark: null,
        isRetry: false,
        day: DAY,
      })
    expect(db.select().from(conceptSchedule).all()).toEqual(schedulesBefore)
    expect(reviewsAnsweredOn(db, DAY)).toBe(0)
    expect(summaryOf(id)).toEqual(workBefore)
  })

  it("moves on from a saved warm-up index past its prompts, recording nothing", async () => {
    const id = await startWarmup()
    db.update(lessonProgress)
      .set({ position: { step: "warmup", index: 5 } })
      .where(eq(lessonProgress.lessonId, L2))
      .run()
    expect(
      await send(id, { expected: warmupAt(5) }, { kind: "warmup-next" })
    ).toEqual({ ok: true })
    expect(lessonRowOf(L2)!.position).toEqual({ step: "guess", index: 0 })
    expect(warmups()).toEqual([])
  })

  it("a re-sent warmup-next writes no second row", async () => {
    const id = await startWarmup()
    const first = randomUUID()
    await send(id, { expected: warmupAt(0) }, { kind: "warmup-next" }, first)
    expect(
      await send(id, { expected: warmupAt(0) }, { kind: "warmup-next" }, first)
    ).toEqual({ ok: true })
    const second = randomUUID()
    await send(id, { expected: warmupAt(1) }, { kind: "warmup-next" }, second)
    // The first, re-sent after the session moved on.
    expect(
      await send(id, { expected: warmupAt(0) }, { kind: "warmup-next" }, first)
    ).toEqual({ ok: true })
    expect(warmups()).toHaveLength(2)
    expect(lessonRowOf(L2)!.position).toEqual({ step: "warmup", index: 2 })
  })

  it("keeps a typed answer's first 2,000 characters, counted as characters", async () => {
    const id = await startWarmup()
    const long = "答".repeat(2001)
    const emoji = "😀".repeat(2001)
    for (const [i, typed] of [long, emoji, "x".repeat(2000)].entries())
      expect(
        await send(
          id,
          { expected: warmupAt(i) },
          { kind: "warmup-next", typed }
        )
      ).toEqual({ ok: true })
    const typedOf = warmups().map(
      (r) => (r.response as { typed: string }).typed
    )
    expect(Array.from(typedOf[0])).toHaveLength(2000)
    expect(typedOf[0]).toBe("答".repeat(2000))
    expect(Array.from(typedOf[1])).toHaveLength(2000)
    expect(typedOf[1]).toBe("😀".repeat(2000))
    expect(typedOf[2]).toBe("x".repeat(2000))
  })

  it("stores a review's typed text and grades and schedules it like the same rating without it", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const queue = sessionRow(id).reviewQueue as ReviewQueueItem[]
    const first = randomUUID()
    const typed = "  the moon pulls the water  "
    await send(
      id,
      { expected: reviewsAt(0) },
      {
        kind: "answer",
        answer: { kind: "rating", grade: "partly", typed },
      },
      first
    )
    await send(id, { expected: reviewsAt(0, first) }, { kind: "answer-next" })
    const second = randomUUID()
    await send(
      id,
      { expected: reviewsAt(1) },
      { kind: "answer", answer: { kind: "rating", grade: "partly" } },
      second
    )

    const [a, b] = ["a", "b"].map((_, i) =>
      db
        .select()
        .from(attempt)
        .all()
        .find((r) => r.id === [first, second][i])!
    )
    expect(a.response).toEqual({
      kind: "rating",
      grade: "partly",
      typed: "the moon pulls the water",
    })
    expect(b.response).toEqual({ kind: "rating", grade: "partly" })
    expect({
      ...a,
      id: "",
      conceptId: "",
      response: null,
      answeredAt: 0,
    }).toEqual({ ...b, id: "", conceptId: "", response: null, answeredAt: 0 })
    const schedule = (conceptId: string) => {
      const {
        courseId,
        conceptId: _c,
        ...rest
      } = db
        .select()
        .from(conceptSchedule)
        .all()
        .find((s) => s.conceptId === conceptId)!
      void courseId
      void _c
      return rest
    }
    expect(schedule(queue[0].conceptId)).toEqual(schedule(queue[1].conceptId))
    expect(reviewsAnsweredOn(db, DAY)).toBe(2)
  })

  it("stores no typed text for blank input, on a rating or a warm-up", async () => {
    const id = await startWarmup()
    await send(
      id,
      { expected: warmupAt(0) },
      { kind: "warmup-next", typed: "\n" }
    )
    await send(
      id,
      { expected: warmupAt(1) },
      { kind: "warmup-next", typed: "   " }
    )
    expect(warmups().map((r) => r.response)).toEqual([
      { lesson: L2, prompt: 0 },
      { lesson: L2, prompt: 1 },
    ])
    leapDue()
    const { id: reviews } = await startNewSession({ kind: "reviews_only" })
    await send(
      reviews,
      { expected: reviewsAt(0) },
      {
        kind: "answer",
        answer: { kind: "rating", grade: "partly", typed: " \n " },
      }
    )
    expect(
      db
        .select()
        .from(attempt)
        .all()
        .find((r) => r.context === "review")?.response
    ).toEqual({ kind: "rating", grade: "partly" })
  })

  it("accepts a rating with no typed text, as in v1.2", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    await send(id, { expected: reviewsAt(0) }, rate("forgot"))
    expect(db.select().from(attempt).all()[0].response).toEqual({
      kind: "rating",
      grade: "forgot",
    })
  })

  it("saves a review draft and deletes it with the rating, not before", async () => {
    leapDue()
    const { id } = await startNewSession({ kind: "reviews_only" })
    const queue = sessionRow(id).reviewQueue as ReviewQueueItem[]
    const item = queue[0]
    if (item.version.kind !== "prompt") throw new Error("expected a prompt")
    const key = reviewDraftKey(LEAP, item.conceptId, item.version.index)
    const other = reviewDraftKey(LEAP, item.conceptId, item.version.index + 1)
    await draftAt(key, "unrevealed")
    await draftAt(other)
    // A reload in between keeps it.
    await getPlayerUnit(id)
    expect(draftRows().find((d) => d.key === key)?.text).toBe("unrevealed")

    await send(id, { expected: reviewsAt(0) }, rate())
    expect(draftRows().map((d) => d.key)).toEqual([other])
  })

  it("saves a warm-up draft by concept and deletes it when that prompt is left", async () => {
    const id = await startWarmup()
    const keys = L1_CONCEPTS.map((c) => warmupDraftKey(ENC, L2, c))
    for (const key of keys) await draftAt(key)
    await send(id, { expected: warmupAt(0) }, { kind: "warmup-next" })
    expect(
      draftRows()
        .map((d) => d.key)
        .sort()
    ).toEqual([keys[1], keys[2]].sort())
  })

  it("refuses a draft key of the wrong shape", async () => {
    const bad = [
      "warmup:x:y:1.5",
      "warmup:x:y:",
      "warmup:x:y",
      "warmup:X:y:c-a",
      "warmup:x:y:c-a:0",
      "review:x:y:-1",
      "review:x:y:1.5",
      "review:x:y:a",
      "review:x:y",
      "review:X:y:1",
      "review:x:y:1\n",
    ]
    for (const key of bad)
      await expect(draftAt(key), key).rejects.toMatchObject({
        code: "bad_draft",
      })
    await draftAt("warmup:x:y:c-a")
    await draftAt("review:x:y:10")
    expect(draftRows()).toHaveLength(2)
  })
})

describe("v1.3 time up and the Recall question (T006)", () => {
  const L1 = "symmetric-ciphers"
  const FULL = 15 * 60_000
  const atRead: ExpectedPosition = {
    session: { unit: "lesson", lessonId: L1 },
    lesson: { step: "read" },
  }
  const lessonRow = (lessonId = L1) =>
    db
      .select()
      .from(lessonProgress)
      .all()
      .find((r) => r.lessonId === lessonId)
  const setActive = (id: string, activeMs: number) =>
    db.update(session).set({ activeMs }).where(eq(session.id, id)).run()

  /** A standard session on Lesson 1 at Read, with a draft saved. */
  async function atReadSession(kind: "standard" | "full_lesson" = "standard") {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind, courseId: ENC })
    await getPlayerUnit(id)
    await saveDraftText({
      key: recallDraftKey(ENC, L1),
      text: "two keys",
      updatedAt: 1,
    })
    return id
  }

  /** Every row the question must leave alone (v1.3 D28). */
  const rows = () => ({
    lessonProgress: db.select().from(lessonProgress).all(),
    session: db.select().from(session).all(),
    shownUp: db.select().from(shownUpDay).all(),
    draft: db.select().from(draft).all(),
    attempt: db.select().from(attempt).all(),
  })

  /** `lessonUnitEstimate` at Recall for Lesson 1, before the ticks. */
  function recallSeconds() {
    const loaded = loadCourseState(db, ENC)!.loaded.lessonsById.get(L1)!
    return lessonUnitEstimate(
      { step: "recall", phase: "write" },
      {
        warmupCount: 0,
        guessCount: loaded.lesson.guesses.length,
        readMinutes: loaded.readMinutes,
        recallQueueLength: null,
      }
    )
  }

  it.each([
    ["time up", FULL],
    // 90 s left, under half of Recall's 210 s (two exercises, v1.4 FR-003).
    ["time left", 13.5 * 60_000],
  ])(
    "asks with %s, with Recall's estimate, and writes nothing",
    async (_, activeMs) => {
      const id = await atReadSession()
      const before = rows()
      expect(
        await send(
          id,
          { expected: atRead },
          { kind: "read-done" },
          randomUUID(),
          activeMs
        )
      ).toEqual({
        ok: false,
        ask: { recallSeconds: recallSeconds(), activeMs },
      })
      expect(rows()).toEqual(before)
    }
  )

  it("asks on the server's larger time from a second tab, and the session goes on", async () => {
    const id = await atReadSession()
    setActive(id, FULL)
    const before = rows()
    expect(
      await send(
        id,
        { expected: atRead },
        { kind: "read-done" },
        randomUUID(),
        60_000
      )
    ).toEqual({
      ok: false,
      ask: { recallSeconds: recallSeconds(), activeMs: FULL },
    })
    expect(rows()).toEqual(before)
    expect(sessionRow(id).endedAt).toBeNull()
  })

  it("Recall now moves on to Recall, once even if re-sent; a later stop is stale", async () => {
    const id = await atReadSession()
    const now = randomUUID()
    const event = { kind: "read-done", recall: "now" } as const
    expect(await send(id, { expected: atRead }, event, now, FULL)).toEqual({
      ok: true,
    })
    expect(lessonRow()!.position).toEqual({ step: "recall", phase: "write" })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "lesson", lessonId: L1 },
      lastEventId: now,
      endedAt: null,
    })
    const after = rows()
    expect(await send(id, { expected: atRead }, event, now, FULL)).toEqual({
      ok: true,
    })
    expect(rows()).toEqual(after)
    expect(
      await send(
        id,
        { expected: atRead },
        { kind: "read-done", recall: "stop" },
        randomUUID(),
        FULL
      )
    ).toEqual({ ok: false, stale: true })
    expect(rows()).toEqual(after)
  })

  it("Stop for today ends the session at Recall, with no confetti; the next session opens there", async () => {
    const id = await atReadSession()
    expect(
      await send(
        id,
        { expected: atRead },
        { kind: "read-done", recall: "stop" },
        randomUUID(),
        FULL
      )
    ).toEqual({ ok: true })
    expect(lessonRow()!.position).toEqual({ step: "recall", phase: "write" })
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
    expect(db.select().from(attempt).all()).toEqual([])
    expect((await getPlayerUnit(id)).unit).toMatchObject({
      kind: "summary",
      line: "Part of Lesson 1. Next time, Lesson 1 from Recall.",
      confetti: false,
    })
    // × on an ended session leaves for the return path (v1.3 D32).
    expect(await exitPlayerSession(id, { activeMs: FULL, drafts: [] })).toEqual(
      { leaveTo: "/" }
    )
    const next = await startNewSession({ kind: "standard", courseId: ENC })
    expect((await getPlayerUnit(next.id)).unit).toMatchObject({
      kind: "recall-write-tick",
      phase: "write",
      pickingUp: true,
    })
  })

  it("moves on to Recall when it fits, whatever the answer", async () => {
    for (const recall of [undefined, "stop", "now"] as const) {
      db.delete(session).run()
      db.delete(lessonProgress).run()
      db.delete(draft).run()
      const id = await atReadSession()
      expect(
        await send(
          id,
          { expected: atRead },
          recall ? { kind: "read-done", recall } : { kind: "read-done" },
          randomUUID(),
          60_000
        )
      ).toEqual({ ok: true })
      expect(lessonRow()!.position).toEqual({ step: "recall", phase: "write" })
      expect(sessionRow(id).endedAt).toBeNull()
    }
  })

  it("ends at the other boundaries as today, with no question", async () => {
    // Guess first → Read.
    putLesson(db, ENC, L1, {
      at: at - 864e5,
      position: { step: "guess", index: 1 },
    })
    const guess = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(guess.id)
    expect(
      await send(
        guess.id,
        {
          expected: {
            session: { unit: "lesson", lessonId: L1 },
            lesson: { step: "guess", index: 1 },
          },
        },
        { kind: "guess-lock", optionId: "g-open-design-public" },
        randomUUID(),
        FULL
      )
    ).toEqual({ ok: true })
    expect(sessionRow(guess.id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
    })
    expect(lessonRow()!.position).toEqual({ step: "read" })

    // Warm up → Guess first, in Lesson 2.
    db.delete(lessonProgress).run()
    putLesson(db, ENC, L1, { at: at - 864e5, day: "2026-11-23" })
    const L2 = "hash-functions"
    putLesson(db, ENC, L2, {
      at: at - 864e5,
      position: { step: "warmup", index: 2 },
    })
    const warm = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(warm.id)
    // Entering in a new session starts the warm-up again (v1.3 D37): put
    // this session at its last prompt, so the next step is Guess first.
    db.update(lessonProgress)
      .set({ position: { step: "warmup", index: 2 } })
      .where(eq(lessonProgress.lessonId, L2))
      .run()
    expect(
      await send(
        warm.id,
        {
          expected: {
            session: { unit: "lesson", lessonId: L2 },
            lesson: { step: "warmup", index: 2 },
          },
        },
        { kind: "warmup-next" },
        randomUUID(),
        FULL
      )
    ).toEqual({ ok: true })
    expect(sessionRow(warm.id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
    })
  })

  it("never asks in a full lesson", async () => {
    const id = await atReadSession("full_lesson")
    expect(
      await send(
        id,
        { expected: atRead },
        { kind: "read-done" },
        randomUUID(),
        4 * FULL
      )
    ).toEqual({ ok: true })
    expect(lessonRow()!.position).toEqual({ step: "recall", phase: "write" })
  })

  it("× on a session at the course-complete screen still shows it", async () => {
    const id = await atReadSession()
    db.update(session)
      .set({
        position: { unit: "end", screen: "course-complete" },
        endedAt: at,
      })
      .where(eq(session.id, id))
      .run()
    expect(await exitPlayerSession(id, { activeMs: 0, drafts: [] })).toEqual({
      leaveTo: null,
    })
  })
})

describe("Resume Read (T007)", () => {
  const L1 = "symmetric-ciphers"
  const key = readDraftKey(ENC, L1)
  const rows = () => db.select().from(draft).all()
  const atRead = async () => {
    putLesson(db, ENC, L1, { at: at - 864e5, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    return id
  }

  it("keeps the section reached while at Read and shows it with the unit (D22)", async () => {
    const id = await atRead()
    await saveDraftText({ key, text: "2", updatedAt: 5 })
    const view = await getPlayerUnit(id)
    if (view.unit.kind !== "read") throw new Error(view.unit.kind)
    expect(view.unit.placeKey).toBe(key)
    expect(view.unit.place).toMatchObject({ key, text: "2", updatedAt: 5 })
    // Nothing reached is a row with the empty text, not a deleted row.
    await saveDraftText({ key, text: "", updatedAt: 6 })
    expect(rows()).toMatchObject([{ key, text: "" }])
  })

  it("deletes it with read-done, and drops a later save without an error (D22, D23)", async () => {
    const id = await atRead()
    await saveDraftText({ key, text: "2", updatedAt: 5 })
    const other = recallDraftKey(ENC, L1)
    await saveDraftText({ key: other, text: "keys", updatedAt: 5 })
    await send(id, await getPlayerUnit(id), { kind: "read-done" })
    expect(rows().map((d) => d.key)).toEqual([other])

    // A debounce or another tab, after the reading is done.
    await saveDraftText({ key, text: "3", updatedAt: 7 })
    await exitPlayerSession(id, {
      activeMs: 0,
      drafts: [{ key, text: "4", updatedAt: 8 }],
    })
    expect(rows().map((d) => d.key)).toEqual([other])
  })

  it("keeps a save that lands just after leaving Read for Guess first (D22)", async () => {
    putLesson(db, ENC, L1, {
      at: at - 864e5,
      position: { step: "guess", index: 1 },
    })
    await saveDraftText({ key, text: "2", updatedAt: 5 })
    expect(rows()).toMatchObject([{ key, text: "2" }])
  })

  it("drops a save for a lesson with no progress (D22)", async () => {
    await saveDraftText({ key, text: "1", updatedAt: 5 })
    expect(rows()).toEqual([])
  })

  it("refuses a read key of the wrong shape", async () => {
    for (const bad of ["read:x", "read:x:y:0", "read:X:y", "read:x:"])
      await expect(
        saveDraftText({ key: bad, text: "1", updatedAt: 1 }),
        bad
      ).rejects.toMatchObject({ code: "bad_draft" })
  })
})
