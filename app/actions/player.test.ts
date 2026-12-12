import { randomUUID } from "node:crypto"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import {
  attempt,
  conceptSchedule,
  draft,
  lessonProgress,
  session,
} from "@/lib/db/schema"
import { getPlayerUnit } from "@/lib/dal/player"
import { startNewSession } from "@/lib/dal/sessions"
import { ENC, LEAP, putLesson, putSchedule, setNow, setupDal } from "@/test/dal"

import {
  exitSession,
  finishUnit,
  recordEvent,
  saveDraft,
  undoSkip,
} from "./player"

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))
const refresh = vi.hoisted(() => vi.fn())
vi.mock("next/cache", () => ({ refresh }))

let db: Db
let close: () => void
const DAY = "2026-11-24"

beforeEach(() => {
  ;({ db, close } = setupDal())
  const at = setNow(`${DAY}T12:00:00Z`)
  refresh.mockClear()
  putLesson(db, LEAP, "leap-rule", { at: at - 3 * 864e5, day: "2026-11-21" })
  putSchedule(db, LEAP, "c-julian", {
    dueDay: DAY,
    lastEventDay: "2026-11-21",
  })
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

const rating = (index: number, answered?: string) => ({
  id: randomUUID(),
  expected: {
    session: { unit: "reviews", index, ...(answered ? { answered } : {}) },
    lesson: null,
  },
  activeMs: 1000,
  event: answered
    ? { kind: "answer-next" }
    : { kind: "answer", answer: { kind: "rating", grade: "partly" } },
})

describe("player actions", () => {
  it("records inside a unit without a refresh, and refreshes at its end", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    const answer = rating(0)
    expect(await recordEvent(id, answer)).toEqual({ ok: true })
    expect(refresh).not.toHaveBeenCalled()
    expect(await finishUnit(id, rating(0, answer.id))).toEqual({ ok: true })
    expect(refresh).toHaveBeenCalledOnce()
    expect(db.select().from(session).get()?.position).toEqual({
      unit: "end",
      screen: "summary",
    })
  })

  it("accepts typed text on a rating, and refuses typed text that is not text", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    const typed = (value: unknown) => ({
      ...rating(0),
      event: {
        kind: "answer",
        answer: { kind: "rating", grade: "partly", typed: value },
      },
    })
    expect(await recordEvent(id, typed(7))).toEqual({
      ok: false,
      refused: true,
    })
    expect(await recordEvent(id, typed("x".repeat(5000)))).toEqual({ ok: true })
    expect(db.select().from(attempt).get()?.response).toEqual({
      kind: "rating",
      grade: "partly",
      typed: "x".repeat(2000),
    })
  })

  it("accepts typed text on a warm-up step, and refuses typed text that is not text", async () => {
    db.delete(conceptSchedule).run() // no review is due: the lesson comes first
    const at = Date.now()
    putLesson(db, ENC, "symmetric-ciphers", {
      at: at - 864e5,
      day: "2026-11-23",
    })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(id) // loading puts the lesson at its first step
    const warmupNext = (index: number, typed?: unknown) => ({
      id: randomUUID(),
      expected: {
        session: { unit: "lesson", lessonId: "hash-functions" },
        lesson: { step: "warmup", index },
      },
      activeMs: 1000,
      event: { kind: "warmup-next", ...(typed === undefined ? {} : { typed }) },
    })
    expect(await recordEvent(id, warmupNext(0, 7))).toEqual({
      ok: false,
      refused: true,
    })
    expect(await recordEvent(id, warmupNext(0, "two tides"))).toEqual({
      ok: true,
    })
    expect(await recordEvent(id, warmupNext(1))).toEqual({ ok: true })
    expect(
      db
        .select()
        .from(attempt)
        .all()
        .map((a) => a.response)
    ).toEqual([
      { lesson: "hash-functions", prompt: 0, typed: "two tides" },
      { lesson: "hash-functions", prompt: 1 },
    ])
  })

  it("does not refresh a stale finish", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    expect(await finishUnit(id, rating(3))).toEqual({ ok: false, stale: true })
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each([
    ["a bad session id", "nope", rating(0)],
    ["an unknown event", randomUUID(), { ...rating(0), event: { kind: "x" } }],
    [
      "an extra field",
      randomUUID(),
      { ...rating(0), event: { kind: "answer-next", extra: 1 } },
    ],
    ["a negative active time", randomUUID(), { ...rating(0), activeMs: -1 }],
    [
      "an active time that is not a number",
      randomUUID(),
      { ...rating(0), activeMs: "1" },
    ],
    // Add to your answers is gone (v1.4 D6): its events and position too.
    [
      "a sticky note",
      randomUUID(),
      { ...rating(0), event: { kind: "note-stick", text: "keys" } },
    ],
    [
      "Skip this step on a board",
      randomUUID(),
      { ...rating(0), event: { kind: "answers-skip" } },
    ],
    [
      "a position at Add to your answers",
      randomUUID(),
      {
        ...rating(0),
        expected: {
          session: { unit: "lesson", lessonId: "l" },
          lesson: { step: "answers", index: 0 },
        },
        event: { kind: "answer-next" },
      },
    ],
    [
      "a guess without an option",
      randomUUID(),
      { ...rating(0), event: { kind: "guess-lock" } },
    ],
  ])("refuses %s", async (_, sessionId, event) => {
    expect(await recordEvent(sessionId, event)).toEqual({
      ok: false,
      refused: true,
    })
  })

  it("refuses an event that does not fit, instead of throwing", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    // answer-next before the review is answered: a DalError.
    const next = { ...rating(0), event: { kind: "answer-next" } }
    expect(await finishUnit(id, next)).toEqual({ ok: false, refused: true })
    expect(refresh).not.toHaveBeenCalled()
  })

  it("clamps an implausible active time instead of refusing the event", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    const answer = { ...rating(0), activeMs: 30 * 24 * 60 * 60 * 1000 }
    expect(await recordEvent(id, answer)).toEqual({ ok: true })
    expect(db.select().from(session).get()?.activeMs).toBe(
      7 * 24 * 60 * 60 * 1000
    )
  })

  it("saves drafts on ×, then replaces the session with Today", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    await expect(
      exitSession(id, 5000, [
        { key: "recall:leap-years:leap-rule", text: "x", updatedAt: 1 },
      ])
    ).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/;/),
    })
    expect(refresh).toHaveBeenCalledOnce()
    expect(db.select().from(session).get()?.endedAt).not.toBeNull()
    expect(db.select().from(draft).all()).toHaveLength(1)
  })

  it("redirects × to the course page the session started on", async () => {
    const courseId = "how-encryption-works"
    const { id } = await startNewSession({
      kind: "standard",
      courseId,
      fromCourse: true,
    })
    await expect(exitSession(id, 5000, [])).rejects.toMatchObject({
      digest: expect.stringMatching(
        /^NEXT_REDIRECT;replace;\/courses\/how-encryption-works;/
      ),
    })
  })

  it("saves a draft", async () => {
    await saveDraft({ key: "short:leap-years:e-x", text: "y", updatedAt: 2 })
    expect(db.select().from(draft).all()).toEqual([
      { key: "short:leap-years:e-x", text: "y", updatedAt: 2 },
    ])
    await expect(
      saveDraft({ key: 1, text: "", updatedAt: 0 })
    ).rejects.toThrow()
  })
})

describe("server failures", () => {
  it("throws a transient database error, so the client retries it", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    // Another connection holds the write lock past the busy timeout.
    db.$client.pragma("busy_timeout = 0")
    const other = new Database(db.$client.name)
    other.exec("BEGIN IMMEDIATE")
    try {
      await expect(recordEvent(id, rating(0))).rejects.toMatchObject({
        code: "SQLITE_BUSY",
      })
    } finally {
      other.exec("ROLLBACK")
      other.close()
    }
    // Once the lock is gone, the same event applies.
    expect(await recordEvent(id, rating(0))).toEqual({ ok: true })
  })
})

describe("undoSkip", () => {
  it("refuses a bad lesson id, and refreshes", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    expect(await undoSkip(id, "Not An Id", randomUUID())).toEqual({
      ok: false,
      refused: true,
    })
    expect(refresh).toHaveBeenCalled()
  })
})

describe("the Recall question's answer (v1.3 D27)", () => {
  const L1 = "symmetric-ciphers"
  async function atRead() {
    db.delete(conceptSchedule).run() // no review is due: the lesson comes first
    putLesson(db, ENC, L1, {
      at: Date.now() - 864e5,
      position: { step: "read" },
    })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(id)
    return id
  }
  const readDone = (event: Record<string, unknown>) => ({
    id: randomUUID(),
    expected: {
      session: { unit: "lesson", lessonId: L1 },
      lesson: { step: "read" },
    },
    activeMs: 15 * 60_000,
    event: { kind: "read-done", ...event },
  })

  it("refuses any answer but now or stop", async () => {
    const id = await atRead()
    for (const recall of ["later", "", null, true])
      expect(await finishUnit(id, readDone({ recall }))).toEqual({
        ok: false,
        refused: true,
      })
    expect(refresh).not.toHaveBeenCalled()
  })

  it("refuses an answer on any other event", async () => {
    const { id } = await startNewSession({ kind: "reviews_only" })
    const answer = rating(0)
    expect(
      await recordEvent(id, {
        ...answer,
        event: { ...answer.event, recall: "now" },
      })
    ).toEqual({ ok: false, refused: true })
    expect(await recordEvent(id, answer)).toEqual({ ok: true })
  })

  it("passes the question on without a refresh, then applies the answer", async () => {
    const id = await atRead()
    expect(await finishUnit(id, readDone({}))).toMatchObject({
      ok: false,
      ask: { activeMs: 15 * 60_000 },
    })
    expect(refresh).not.toHaveBeenCalled()
    expect(await finishUnit(id, readDone({ recall: "now" }))).toEqual({
      ok: true,
    })
    expect(refresh).toHaveBeenCalledOnce()
  })
})

describe("a Recall short answer's response (v1.4 D12)", () => {
  const LESSON = "symmetric-ciphers"
  const KERCKHOFFS = "e-kerckhoffs-recall"

  async function atShortAnswer() {
    db.delete(conceptSchedule).run() // no review is due: the lesson comes first
    putLesson(db, ENC, LESSON, {
      at: Date.now() - 864e5,
      position: { step: "recall", phase: "exercises", index: 1 },
    })
    db.update(lessonProgress)
      .set({
        recallQueue: ["e-shared-key-recall", KERCKHOFFS],
        recallTicked: [],
      })
      .where(eq(lessonProgress.lessonId, LESSON))
      .run()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    expect(view.expected.lesson).toEqual({
      step: "recall",
      phase: "exercises",
      index: 1,
    })
    return { id, expected: view.expected }
  }
  const answer = (
    expected: unknown,
    response: Record<string, unknown>,
    confidence: unknown = null
  ) => ({
    id: randomUUID(),
    expected,
    activeMs: 1000,
    event: {
      kind: "answer",
      answer: { kind: "exercise", response, confidence },
    },
  })

  it.each([
    [
      "both ticks and a rating",
      { type: "short", text: "x", ticked: [0], rating: "right" },
    ],
    ["neither ticks nor a rating", { type: "short", text: "x" }],
    ["no text", { type: "short", rating: "right" }],
    ["a rating that is not one", { type: "short", text: "x", rating: "fine" }],
    ["ticks, in Recall", { type: "short", text: "x", ticked: [0] }],
    [
      "a rating on another type",
      { type: "mc", optionId: "e-kerckhoffs-recall-a", rating: "right" },
    ],
  ])("refuses %s and writes nothing", async (_, response) => {
    const { id, expected } = await atShortAnswer()
    const before = db.select().from(lessonProgress).all()
    expect(await recordEvent(id, answer(expected, response))).toEqual({
      ok: false,
      refused: true,
    })
    expect(db.select().from(attempt).all()).toEqual([])
    expect(db.select().from(lessonProgress).all()).toEqual(before)
  })

  it("records a rating", async () => {
    const { id, expected } = await atShortAnswer()
    expect(
      await recordEvent(
        id,
        answer(expected, { type: "short", text: "x", rating: "partly" })
      )
    ).toEqual({ ok: true })
    expect(db.select().from(attempt).get()).toMatchObject({
      exerciseId: KERCKHOFFS,
      selfMark: "partial",
      grade: "partly",
    })
  })
})
