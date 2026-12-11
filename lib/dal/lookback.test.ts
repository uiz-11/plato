import { randomUUID } from "node:crypto"

import { eq } from "drizzle-orm"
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
} from "@/lib/db/schema"
import type { ReviewQueueItem } from "@/lib/engine/session"
import type {
  AttemptContext,
  Confidence,
  Grade,
  LessonPosition,
  SessionPosition,
} from "@/lib/engine/types"
import { ENC, putSchedule, setNow, setupDal } from "@/test/dal"

import { readLookBack, type LookBackItem } from "./lookback"
import { startNewSession } from "./sessions"

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

let db: Db
let close: () => void
let at: number
const DAY = "2026-11-24"
const L1 = "symmetric-ciphers"
const L2 = "hash-functions"
const SYMMETRIC = ["c-shared-key", "c-kerckhoffs", "c-key-length"]

beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow(`${DAY}T12:00:00Z`)
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

/** An open session on `ENC`, positioned on `L2` unless told otherwise. */
async function startSession(position?: SessionPosition) {
  const { id } = await startNewSession({ kind: "standard", courseId: ENC })
  if (position)
    db.update(session).set({ position }).where(eq(session.id, id)).run()
  return id
}

function setLesson(
  lessonId: string,
  o: {
    session?: string | null
    position?: LessonPosition | null
    skipped?: boolean
    recallText?: string | null
    recallTicked?: string[] | null
    completed?: boolean
  }
) {
  const row = {
    courseId: ENC,
    lessonId,
    skipped: o.skipped ?? false,
    position: o.position === undefined ? { step: "done" as const } : o.position,
    recallText: o.recallText ?? null,
    recallTicked: o.recallTicked ?? null,
    lastSessionId: o.session ?? null,
    completedAt: o.completed ? at : null,
    completedDay: o.completed ? DAY : null,
    updatedAt: at,
  }
  db.insert(lessonProgress)
    .values(row)
    .onConflictDoUpdate({
      target: [lessonProgress.courseId, lessonProgress.lessonId],
      set: row,
    })
    .run()
}

let tick = 0
function addAttempt(o: {
  session: string
  context: AttemptContext
  conceptId?: string
  exerciseId?: string
  response: unknown
  grade?: Grade
  confidence?: Confidence
  correct?: boolean
  isRetry?: boolean
  answeredAt?: number
  id?: string
}) {
  const id = o.id ?? randomUUID()
  db.insert(attempt)
    .values({
      id,
      sessionId: o.session,
      context: o.context,
      courseId: ENC,
      conceptId: o.conceptId ?? null,
      exerciseId: o.exerciseId ?? null,
      response: o.response,
      grade: o.grade ?? null,
      correct: o.correct ?? null,
      confidence: o.confidence ?? null,
      isRetry: o.isRetry ?? false,
      day: DAY,
      answeredAt: o.answeredAt ?? at + ++tick,
    })
    .run()
  return id
}

const warmup = (s: string, lesson: string, prompt: number, typed?: string) =>
  addAttempt({
    session: s,
    context: "warmup",
    conceptId: SYMMETRIC[prompt],
    response: { lesson, prompt, ...(typed ? { typed } : {}) },
  })

const mc = (optionId: string) => ({
  kind: "exercise" as const,
  response: { type: "mc" as const, optionId },
  confidence: "sure" as const,
})

const guess = (lessonId: string, guessId: string, optionId: string) =>
  db
    .insert(guessAnswer)
    .values({ courseId: ENC, lessonId, guessId, optionId, answeredAt: at })
    .run()

const warmupFor = (s: string, conceptId: string) =>
  addAttempt({
    session: s,
    context: "warmup",
    conceptId,
    response: { lesson: L2, prompt: 0 },
  })

const kinds = (items: LookBackItem[]) => items.map((i) => i.kind)
const reviewQueue = (id: string, queue: ReviewQueueItem[]) =>
  db.update(session).set({ reviewQueue: queue }).where(eq(session.id, id)).run()

const snapshot = () => ({
  attempt: db.select().from(attempt).all(),
  schedule: db.select().from(conceptSchedule).all(),
  progress: db.select().from(lessonProgress).all(),
  guess: db.select().from(guessAnswer).all(),
  note: db.select().from(answerNote).all(),
  draft: db.select().from(draft).all(),
  session: db.select().from(session).all(),
})

describe("readLookBack (T002)", () => {
  it("lists reviews, then each lesson in syllabus order, then the checkpoint, with every field", async () => {
    const id = await startSession({
      unit: "checkpoint",
      moduleId: "shared-secrets",
      index: 1,
    })
    // Reviews: a prompt rated with typed text, then an exercise.
    reviewQueue(id, [
      {
        courseId: ENC,
        conceptId: SYMMETRIC[0],
        version: { kind: "prompt", index: 0 },
      },
      {
        courseId: ENC,
        conceptId: SYMMETRIC[0],
        version: { kind: "exercise", exerciseId: "e-shared-key-review" },
      },
      {
        courseId: ENC,
        conceptId: SYMMETRIC[1],
        version: { kind: "prompt", index: 0 },
      },
    ])
    const r1 = addAttempt({
      session: id,
      context: "review",
      conceptId: SYMMETRIC[0],
      response: { kind: "rating", grade: "partly", typed: "one key" },
      grade: "partly",
    })
    const r2 = addAttempt({
      session: id,
      context: "review",
      conceptId: SYMMETRIC[0],
      exerciseId: "e-shared-key-review",
      response: mc("e-shared-key-review-x"),
      grade: "forgot",
      confidence: "sure",
      correct: false,
    })

    // L2 was worked on first in the session but L1 comes first in the syllabus.
    setLesson(L2, {
      session: id,
      completed: true,
      recallText: "hashes",
      recallTicked: ["c-hash-fingerprint"],
    })
    setLesson(L1, {
      session: id,
      completed: true,
      recallText: "keys",
      recallTicked: ["c-shared-key", "c-kerckhoffs"],
    })
    warmup(id, L2, 0, "a fingerprint")
    guess(L1, "g-caesar", "g-caesar-25")
    guess(L1, "g-open-design", "g-open-design-secret")
    addAttempt({
      session: id,
      context: "recall",
      exerciseId: "e-shared-key-recall",
      response: mc("e-shared-key-recall-same"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
    })
    db.insert(answerNote)
      .values({
        id: "n1",
        courseId: ENC,
        keyQuestionId: "q2",
        lessonId: L1,
        text: "the key stays secret",
        createdAt: at,
        updatedAt: at,
      })
      .run()
    addAttempt({
      session: id,
      context: "checkpoint",
      exerciseId: "x-secrets-key",
      response: mc("x-secrets-key-copy"),
      grade: "remembered",
      confidence: "not_sure",
      correct: true,
    })

    const view = await readLookBack(id)
    expect(kinds(view.items)).toEqual([
      "review",
      "review",
      "guess",
      "guess",
      "read",
      "recall-notes",
      "recall-exercise",
      "answers-note",
      "warmup",
      "read",
      "recall-notes",
      "checkpoint-exercise",
    ])
    const [a, b, g1, , read1, notes1, ex1, note1, w, , notes2, cx] = view.items
    expect(a).toMatchObject({
      kind: "review",
      attemptId: r1,
      index: 0,
      typed: "one key",
      grade: "partly",
      confidence: null,
      review: { conceptId: SYMMETRIC[0], version: { kind: "prompt" } },
    })
    expect(b).toMatchObject({
      kind: "review",
      attemptId: r2,
      index: 1,
      grade: "forgot",
      confidence: "sure",
      correct: false,
      review: { version: { kind: "exercise" } },
    })
    expect(g1).toMatchObject({
      kind: "guess",
      lessonId: L1,
      guessId: "g-caesar",
      picked: "g-caesar-25",
    })
    expect(read1).toMatchObject({
      kind: "read",
      lessonId: L1,
      guessPicks: {
        "g-caesar": "g-caesar-25",
        "g-open-design": "g-open-design-secret",
      },
    })
    expect(notes1).toMatchObject({
      kind: "recall-notes",
      text: "keys",
      ticked: ["c-shared-key", "c-kerckhoffs"],
    })
    expect(ex1).toMatchObject({
      kind: "recall-exercise",
      confidence: "sure",
      correct: true,
      grade: "remembered",
      item: { exercise: { id: "e-shared-key-recall" } },
    })
    expect(note1).toMatchObject({
      kind: "answers-note",
      keyQuestionId: "q2",
      text: "the key stays secret",
    })
    expect(w).toMatchObject({
      kind: "warmup",
      lessonId: L2,
      conceptId: SYMMETRIC[0],
      typed: "a fingerprint",
    })
    expect(notes2).toMatchObject({ kind: "recall-notes", text: "hashes" })
    expect(cx).toMatchObject({
      kind: "checkpoint-exercise",
      moduleId: "shared-secrets",
      label: "1 of 6 · Lessons 1–2",
      confidence: "not_sure",
      item: { exercise: { id: "x-secrets-key" } },
    })
    // The third review was never answered.
    expect(view.items.filter((i) => i.kind === "review")).toHaveLength(2)
  })

  it("leaves out what was not reached, and a warm-up from before v1.3", async () => {
    const id = await startSession()
    setLesson(L2, { session: id, position: { step: "guess", index: 1 } })
    guess(L2, "g-hash-length", "g-hash-length-film")
    reviewQueue(id, [
      {
        courseId: ENC,
        conceptId: SYMMETRIC[0],
        version: { kind: "prompt", index: 0 },
      },
    ])
    const view = await readLookBack(id)
    // One answered guess; no Read, no notes, no unanswered review, no warm-up.
    expect(kinds(view.items)).toEqual(["guess"])
  })

  it("holds a Read item once the position is past Read, with its brief", async () => {
    const id = await startSession()
    setLesson(L2, { session: id, position: { step: "recall", phase: "write" } })
    guess(L2, "g-hash-length", "g-hash-length-film")
    const view = await readLookBack(id)
    expect(kinds(view.items)).toEqual(["guess", "read"])
    expect(Object.keys(view.briefs)).toEqual([`${ENC}/${L2}`])
    expect(view.briefs[`${ENC}/${L2}`].guessPicks).toEqual({})
    // The whole view survives the trip to the client.
    expect(JSON.parse(JSON.stringify(view))).toEqual(view)
    setLesson(L2, { session: id, position: { step: "read" } })
    expect(kinds((await readLookBack(id)).items)).toEqual(["guess"])
  })

  it("leaves out a lesson completed in an earlier session, and takes a resumed one whole", async () => {
    const earlier = await startSession()
    db.update(session).set({ endedAt: at }).where(eq(session.id, earlier)).run()
    setLesson(L1, { session: earlier, completed: true })
    guess(L1, "g-caesar", "g-caesar-25")
    setLesson(L2, {
      session: earlier,
      position: { step: "recall", phase: "write" },
    })
    guess(L2, "g-hash-length", "g-hash-length-film")
    warmup(earlier, L2, 0)
    const earlierRecall = addAttempt({
      session: earlier,
      context: "recall",
      exerciseId: "e-fingerprint-recall",
      response: mc("x"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
    })

    const id = await startNewSession({ kind: "standard", courseId: ENC }).then(
      (s) => s.id
    )
    // The new session resumes L2: entering it takes the lesson over.
    setLesson(L2, { session: id, position: { step: "recall", phase: "write" } })
    const view = await readLookBack(id)
    // L1 stays out. L2's steps from the earlier session are in, once each.
    expect(kinds(view.items)).toEqual([
      "warmup",
      "guess",
      "read",
      "recall-exercise",
    ])
    expect(view.items[3]).toMatchObject({ attemptId: earlierRecall })
    expect(
      view.items.every((i) => !("lessonId" in i) || i.lessonId === L2)
    ).toBe(true)
  })

  it("leaves out a skipped lesson whole, and puts it back when the skip is undone", async () => {
    const id = await startSession()
    setLesson(L2, {
      session: id,
      position: { step: "guess", index: 1 },
      skipped: true,
    })
    guess(L2, "g-hash-length", "g-hash-length-film")
    expect((await readLookBack(id)).items).toEqual([])
    setLesson(L2, {
      session: id,
      position: { step: "guess", index: 1 },
      skipped: false,
    })
    expect(kinds((await readLookBack(id)).items)).toEqual(["guess"])
  })

  it("keeps a review's question and answer after the schedule changes: the queue is stored", async () => {
    const id = await startSession()
    reviewQueue(id, [
      {
        courseId: ENC,
        conceptId: SYMMETRIC[0],
        version: { kind: "exercise", exerciseId: "e-shared-key-review" },
      },
      {
        courseId: ENC,
        conceptId: SYMMETRIC[0],
        version: { kind: "exercise", exerciseId: "e-shared-key-review" },
      },
      {
        courseId: ENC,
        conceptId: SYMMETRIC[1],
        version: { kind: "prompt", index: 0 },
      },
    ])
    addAttempt({
      session: id,
      context: "review",
      conceptId: SYMMETRIC[0],
      exerciseId: "e-shared-key-review",
      response: mc("a"),
      grade: "forgot",
      confidence: "sure",
      correct: false,
    })
    addAttempt({
      session: id,
      context: "review",
      conceptId: SYMMETRIC[0],
      exerciseId: "e-shared-key-review",
      response: mc("b"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
      isRetry: true,
    })
    addAttempt({
      session: id,
      context: "review",
      conceptId: SYMMETRIC[1],
      response: { kind: "rating", grade: "partly" },
      grade: "partly",
    })
    const before = await readLookBack(id)
    // Another day and another schedule: the list reads the stored queue.
    putSchedule(db, ENC, SYMMETRIC[2], {
      dueDay: DAY,
      lastEventDay: "2026-11-01",
    })
    setNow("2026-11-30T12:00:00Z")
    const after = await readLookBack(id)
    expect(after).toEqual(before)
    expect(
      after.items.map((i) =>
        i.kind === "review" ? [i.review.conceptId, i.isRetry] : null
      )
    ).toEqual([
      [SYMMETRIC[0], false],
      [SYMMETRIC[0], true],
      [SYMMETRIC[1], false],
    ])
  })

  it("leaves out a stored answer whose content is gone or that is not to its queue item's question", async () => {
    const id = await startSession({ unit: "reviews", index: 3 })
    const q = (conceptId: string): ReviewQueueItem => ({
      courseId: ENC,
      conceptId,
      version: { kind: "prompt", index: 0 },
    })
    reviewQueue(id, [q("c-gone"), q(SYMMETRIC[0]), q(SYMMETRIC[1])])
    const rate = (conceptId: string) =>
      addAttempt({
        session: id,
        context: "review",
        conceptId,
        response: { kind: "rating", grade: "partly" },
        grade: "partly",
      })
    rate("c-gone") // its concept no longer exists in any lesson
    rate(SYMMETRIC[2]) // not an answer to the second queue item
    const ok = rate(SYMMETRIC[1])
    setLesson(L2, { session: id, position: { step: "guess", index: 1 } })
    warmupFor(id, "c-gone")
    guess(L2, "g-hash-length", "g-hash-length-film")
    const view = await readLookBack(id)
    // The rest of the list still reads.
    expect(
      view.items.map((i) => (i.kind === "review" ? i.attemptId : i.kind))
    ).toEqual([ok, "guess"])
  })

  it("lists only the last session's warm-up when a later one started it again (v1.3 D37)", async () => {
    const earlier = await startSession()
    db.update(session).set({ endedAt: at }).where(eq(session.id, earlier)).run()
    warmup(earlier, L2, 0)
    warmup(earlier, L2, 1)
    const id = await startNewSession({ kind: "standard", courseId: ENC }).then(
      (s) => s.id
    )
    setLesson(L2, { session: id, position: { step: "guess", index: 0 } })
    const w0 = warmup(id, L2, 0)
    const w1 = warmup(id, L2, 1)
    const view = await readLookBack(id)
    expect(
      view.items.flatMap((i) => (i.kind === "warmup" ? [i.attemptId] : []))
    ).toEqual([w0, w1])
  })

  it("lists warm-ups by their prompt, not by when they were stored", async () => {
    const id = await startSession()
    setLesson(L2, { session: id, position: { step: "guess", index: 0 } })
    const w2 = warmup(id, L2, 2)
    const w0 = warmup(id, L2, 0)
    const w1 = warmup(id, L2, 1)
    const view = await readLookBack(id)
    expect(
      view.items.flatMap((i) => (i.kind === "warmup" ? [i.attemptId] : []))
    ).toEqual([w0, w1, w2])
  })

  it("lists a Recall exercise answered again after a wrong Sure as two items", async () => {
    const id = await startSession()
    setLesson(L2, {
      session: id,
      position: { step: "recall", phase: "exercises", index: 2 },
    })
    const ex = (isRetry: boolean, optionId: string) =>
      addAttempt({
        session: id,
        context: "recall",
        exerciseId: "e-fingerprint-recall",
        response: mc(optionId),
        grade: isRetry ? "remembered" : "forgot",
        confidence: "sure",
        correct: isRetry,
        isRetry,
      })
    const first = ex(false, "a")
    const retry = ex(true, "b")
    const view = await readLookBack(id)
    const items = view.items.flatMap((i) =>
      i.kind === "recall-exercise" ? [i] : []
    )
    expect(items.map((i) => [i.attemptId, i.isRetry])).toEqual([
      [first, false],
      [retry, true],
    ])
  })

  it("lists a checkpoint's answers from an earlier session when this session is at it and has answered nothing yet", async () => {
    const earlier = await startSession()
    db.update(session).set({ endedAt: at }).where(eq(session.id, earlier)).run()
    const answered = [
      "x-secrets-key",
      "x-secrets-bits",
      "x-secrets-vendor",
    ].map((exerciseId) =>
      addAttempt({
        session: earlier,
        context: "checkpoint",
        exerciseId,
        response: mc("x"),
        grade: "remembered",
        confidence: "sure",
        correct: true,
      })
    )
    const id = await startNewSession({ kind: "standard", courseId: ENC }).then(
      (s) => s.id
    )
    db.update(session)
      .set({
        position: { unit: "checkpoint", moduleId: "shared-secrets", index: 3 },
      })
      .where(eq(session.id, id))
      .run()
    const view = await readLookBack(id)
    expect(
      view.items.flatMap((i) =>
        i.kind === "checkpoint-exercise" ? [i.attemptId] : []
      )
    ).toEqual(answered)
  })

  it("orders answers that share a millisecond by insertion, not by id", async () => {
    const id = await startSession()
    setLesson(L2, {
      session: id,
      position: { step: "recall", phase: "exercises", index: 2 },
    })
    // Ids sort the other way round from how they were inserted.
    const first = addAttempt({
      id: "z-first",
      session: id,
      context: "recall",
      exerciseId: "e-fingerprint-recall",
      response: mc("x"),
      answeredAt: at,
    })
    const second = addAttempt({
      id: "a-second",
      session: id,
      context: "recall",
      exerciseId: "e-one-way-recall",
      response: mc("x"),
      answeredAt: at,
    })
    const view = await readLookBack(id)
    expect(
      view.items.flatMap((i) =>
        i.kind === "recall-exercise" ? [i.attemptId] : []
      )
    ).toEqual([first, second])
  })

  it("lists a checkpoint answered over two sessions in the order answered, with a retry as its own item", async () => {
    const earlier = await startSession()
    db.update(session).set({ endedAt: at }).where(eq(session.id, earlier)).run()
    const cp = (
      s: string,
      ex: string,
      confidence: Confidence,
      isRetry = false
    ) =>
      addAttempt({
        session: s,
        context: "checkpoint",
        exerciseId: ex,
        response: mc("x"),
        grade: "remembered",
        confidence,
        correct: true,
        isRetry,
      })
    const a = cp(earlier, "x-secrets-key", "sure")
    const b = cp(earlier, "x-secrets-bits", "guess")
    const c = cp(earlier, "x-secrets-vendor", "not_sure")
    const id = await startNewSession({ kind: "standard", courseId: ENC }).then(
      (s) => s.id
    )
    db.update(session)
      .set({
        position: { unit: "checkpoint", moduleId: "shared-secrets", index: 3 },
      })
      .where(eq(session.id, id))
      .run()
    const d = cp(id, "x-secrets-download", "sure")
    const e = cp(id, "x-secrets-download", "sure", true)
    const view = await readLookBack(id)
    const checkpoint = view.items.filter(
      (i) => i.kind === "checkpoint-exercise"
    )
    expect(checkpoint.map((i) => i.attemptId)).toEqual([a, b, c, d, e])
    expect(checkpoint.map((i) => i.confidence)).toEqual([
      "sure",
      "guess",
      "not_sure",
      "sure",
      "sure",
    ])
    expect(checkpoint.map((i) => i.isRetry)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ])
    // A module this session never touched has nothing here.
    expect(checkpoint.every((i) => i.moduleId === "shared-secrets")).toBe(true)
  })

  it("leaves out a checkpoint the session did not touch", async () => {
    const earlier = await startSession()
    db.update(session).set({ endedAt: at }).where(eq(session.id, earlier)).run()
    addAttempt({
      session: earlier,
      context: "checkpoint",
      exerciseId: "x-secrets-key",
      response: mc("x"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
    })
    const id = await startNewSession({ kind: "standard", courseId: ENC }).then(
      (s) => s.id
    )
    expect((await readLookBack(id)).items).toEqual([])
  })

  it("leaves out another module's checkpoint answers when the session touched one module", async () => {
    const earlier = await startSession()
    db.update(session).set({ endedAt: at }).where(eq(session.id, earlier)).run()
    addAttempt({
      session: earlier,
      context: "checkpoint",
      exerciseId: "x-public-clock",
      response: mc("x"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
    })
    const id = await startNewSession({ kind: "standard", courseId: ENC }).then(
      (s) => s.id
    )
    const mine = addAttempt({
      session: id,
      context: "checkpoint",
      exerciseId: "x-secrets-key",
      response: mc("x"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
    })
    const view = await readLookBack(id)
    expect(
      view.items.flatMap((i) =>
        i.kind === "checkpoint-exercise" ? [i.attemptId] : []
      )
    ).toEqual([mine])
  })

  it("writes nothing", async () => {
    const id = await startSession({
      unit: "checkpoint",
      moduleId: "shared-secrets",
      index: 1,
    })
    setLesson(L1, {
      session: id,
      completed: true,
      recallText: "k",
      recallTicked: ["c-shared-key"],
    })
    guess(L1, "g-caesar", "g-caesar-25")
    warmup(id, L1, 0)
    addAttempt({
      session: id,
      context: "checkpoint",
      exerciseId: "x-secrets-key",
      response: mc("x"),
      grade: "remembered",
      confidence: "sure",
      correct: true,
    })
    db.insert(draft)
      .values({ key: "short:ENC:e", text: "unsent", updatedAt: at })
      .run()
    putSchedule(db, ENC, SYMMETRIC[0], {
      dueDay: DAY,
      lastEventDay: "2026-11-01",
    })
    const before = snapshot()
    const view = await readLookBack(id)
    expect(view.items.length).toBeGreaterThan(3)
    expect(snapshot()).toEqual(before)
  })

  it("404s an unknown session", async () => {
    await expect(readLookBack("nope")).rejects.toMatchObject({
      code: "unknown_session",
    })
  })
})
