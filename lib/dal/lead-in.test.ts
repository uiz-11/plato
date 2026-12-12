import { randomUUID } from "node:crypto"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import {
  attempt,
  conceptSchedule,
  draft,
  lessonProgress,
  session,
  shownUpDay,
} from "@/lib/db/schema"
import type { PlayerEvent } from "@/lib/engine/player"
import type { ReviewQueueItem } from "@/lib/engine/session"
import { ENC, LEAP, putLesson, putSchedule, setNow, setupDal } from "@/test/dal"

import { reviewsAnsweredOn } from "./load"
import {
  applyPlayerEvent,
  getPlayerUnit,
  saveDraftText,
  type PlayerView,
} from "./player"
import { startNewSession } from "./sessions"

// v1.4 T003: Warm up becomes lead-in reviews (FR-001, D20–D26), through the
// session page's own calls.

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

let db: Db
let close: () => void
let at: number
// Tests that answer reviews one by one through the session page: slower on CI.
const LONG = 60_000
const DAY = "2026-11-24"
const YESTERDAY = "2026-11-23"
const L1 = "symmetric-ciphers"
const L2 = "hash-functions"
// Lesson 1's concepts, in authored order.
const L1_CONCEPTS = ["c-shared-key", "c-kerckhoffs", "c-key-length"]
const [SHARED, KERCKHOFFS, KEY_LENGTH] = L1_CONCEPTS

beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow(`${DAY}T12:00:00Z`)
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

/** Lesson 1 completed yesterday; `due` of its concepts due today. */
function lesson1Done(due: string[] = []) {
  putLesson(db, ENC, L1, { at: at - 864e5, day: YESTERDAY })
  for (const c of L1_CONCEPTS)
    putSchedule(db, ENC, c, {
      dueDay: due.includes(c) ? DAY : "2026-11-26",
      lastEventDay: YESTERDAY,
      intervalDays: 2,
    })
}

const queue = (id: string) =>
  db
    .select()
    .from(session)
    .all()
    .find((s) => s.id === id)!.reviewQueue as ReviewQueueItem[]

function send(
  id: string,
  view: Pick<PlayerView, "expected">,
  event: PlayerEvent,
  activeMs = 1000
) {
  return applyPlayerEvent(id, {
    id: randomUUID(),
    expected: view.expected,
    activeMs,
    event,
  })
}

const rate = (grade: "forgot" | "partly" | "remembered") =>
  ({ kind: "answer", answer: { kind: "rating", grade } }) as const

/** Answers every review left with `grade`, then moves on. */
async function finishReviews(id: string, grade = "remembered" as const) {
  for (;;) {
    const view = await getPlayerUnit(id)
    if (view.unit.kind !== "reviews") return view
    await send(id, view, rate(grade))
    await send(id, await getPlayerUnit(id), { kind: "answer-next" })
  }
}

const schedule = (conceptId: string) =>
  db
    .select()
    .from(conceptSchedule)
    .all()
    .find((r) => r.conceptId === conceptId)!

describe("Lesson 2 the day after Lesson 1 (FR-001)", () => {
  it(
    "asks Lesson 1's first three concepts as reviews, then Guess first with three steps",
    async () => {
      lesson1Done([KERCKHOFFS])
      const { id } = await startNewSession({ kind: "standard", courseId: ENC })
      // The due one is asked once, as a lead-in, not again as a regular review.
      expect(queue(id).map((q) => [q.conceptId, q.leadIn])).toEqual([
        [SHARED, { due: false }],
        [KERCKHOFFS, { due: true }],
        [KEY_LENGTH, { due: false }],
      ])
      const view = await getPlayerUnit(id)
      expect(view.unit.kind).toBe("reviews")
      if (view.unit.kind !== "reviews") throw new Error()
      expect(view.unit.items).toHaveLength(3)
      // With no other review due, the title reads as any review block's.
      expect(view.frame.title).toBe("Reviews then Lesson 2")

      const lesson = await finishReviews(id)
      expect(lesson.expected.lesson).toEqual({ step: "guess", index: 0 })
      expect(lesson.frame.steps).toMatchObject({
        lessonId: L2,
        current: "guess",
      })
    },
    LONG
  )

  it(
    "asks the regular reviews first, then the lead-in (D21)",
    async () => {
      lesson1Done()
      // Three regular reviews due, in another course.
      putLesson(db, LEAP, "leap-rule", {
        at: at - 3 * 864e5,
        day: "2026-11-21",
      })
      const leap = ["c-tropical-year", "c-julian", "c-gregorian-rule"]
      for (const c of leap)
        putSchedule(db, LEAP, c, { dueDay: DAY, lastEventDay: "2026-11-21" })
      const { id } = await startNewSession({ kind: "standard", courseId: ENC })
      const stored = queue(id)
      expect(stored.map((q) => [q.courseId, q.leadIn !== undefined])).toEqual([
        [LEAP, false],
        [LEAP, false],
        [LEAP, false],
        [ENC, true],
        [ENC, true],
        [ENC, true],
      ])
      expect(stored.slice(3).map((q) => q.conceptId)).toEqual(L1_CONCEPTS)
      // The session page asks them in that order.
      const asked: string[] = []
      for (;;) {
        const view = await getPlayerUnit(id)
        if (view.unit.kind !== "reviews") break
        asked.push(view.unit.items[view.unit.index].courseId)
        await send(id, view, rate("remembered"))
        await send(id, await getPlayerUnit(id), { kind: "answer-next" })
      }
      expect(asked).toEqual([LEAP, LEAP, LEAP, ENC, ENC, ENC])
    },
    LONG
  )

  it("scores a due one as a review and leaves a not-due one's schedule as it was", async () => {
    lesson1Done([KERCKHOFFS])
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const before = {
      shared: schedule(SHARED),
      kerckhoffs: schedule(KERCKHOFFS),
    }
    // SHARED, not due, rated Forgot: only its attempt, the session, its
    // draft and the day's shown-up row may change (D24).
    const otherTables = () => ({
      schedules: db.select().from(conceptSchedule).all(),
      lessons: db.select().from(lessonProgress).all(),
    })
    const tables = otherTables()
    let view = await getPlayerUnit(id)
    await send(id, view, rate("forgot"))
    expect(schedule(SHARED)).toEqual(before.shared)
    expect(otherTables()).toEqual(tables)
    expect(db.select().from(attempt).get()).toMatchObject({
      context: "review",
      conceptId: SHARED,
      grade: "forgot",
      response: { kind: "rating", grade: "forgot", leadIn: true },
    })
    await send(id, await getPlayerUnit(id), { kind: "answer-next" })

    // KERCKHOFFS, due, rated Forgot: a review like any other.
    view = await getPlayerUnit(id)
    await send(id, view, rate("forgot"))
    expect(schedule(KERCKHOFFS)).toMatchObject({
      dueDay: "2026-11-25",
      lastEventDay: DAY,
      lastGrade: "forgot",
      versionCursor: before.kerckhoffs.versionCursor + 1,
    })
  })

  it(
    "leaves every lead-in answer out of the daily count",
    async () => {
      lesson1Done([KERCKHOFFS])
      const { id } = await startNewSession({ kind: "standard", courseId: ENC })
      await finishReviews(id)
      expect(db.select().from(attempt).all()).toHaveLength(3)
      expect(reviewsAnsweredOn(db, DAY)).toBe(0)
    },
    LONG
  )

  it(
    "keeps a lead-in not due when the day turns before it is answered (D23)",
    async () => {
      // Assembled at 23:59 the day before KERCKHOFFS is due; answered after 04:00.
      putLesson(db, ENC, L1, { at: at - 2 * 864e5, day: "2026-11-22" })
      for (const c of L1_CONCEPTS)
        putSchedule(db, ENC, c, {
          dueDay: c === KERCKHOFFS ? "2026-11-25" : "2026-11-28",
          lastEventDay: "2026-11-22",
          intervalDays: 3,
        })
      at = setNow(`${DAY}T23:59:00Z`)
      const { id } = await startNewSession({ kind: "standard", courseId: ENC })
      expect(queue(id).find((q) => q.conceptId === KERCKHOFFS)?.leadIn).toEqual(
        {
          due: false,
        }
      )
      const before = schedule(KERCKHOFFS)
      at = setNow("2026-11-25T05:00:00Z")
      let view = await getPlayerUnit(id)
      await send(id, view, rate("remembered"))
      await send(id, await getPlayerUnit(id), { kind: "answer-next" })
      view = await getPlayerUnit(id)
      await send(id, view, rate("forgot"))
      expect(schedule(KERCKHOFFS)).toEqual(before)
    },
    LONG
  )
})

describe("no lead-in", () => {
  it("in a session started by Keep going (D22)", async () => {
    lesson1Done()
    const { id } = await startNewSession({
      kind: "standard",
      courseId: ENC,
      keepGoing: true,
    })
    expect(queue(id)).toEqual([])
    expect((await getPlayerUnit(id)).expected.lesson).toEqual({
      step: "guess",
      index: 0,
    })
  })

  it("in a session that opens with a checkpoint", async () => {
    lesson1Done()
    putLesson(db, ENC, L2, { at: at - 864e5 / 2, day: YESTERDAY })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    expect(view.expected.session.unit).toBe("checkpoint")
    expect(queue(id)).toEqual([])
  })

  it("for a lesson resumed past its first step", async () => {
    lesson1Done()
    putLesson(db, ENC, L2, { at, position: { step: "read" } })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    expect(queue(id)).toEqual([])
  })

  it("in Reviews only", async () => {
    lesson1Done([KERCKHOFFS])
    const { id } = await startNewSession({ kind: "reviews_only" })
    expect(queue(id).map((q) => [q.conceptId, q.leadIn])).toEqual([
      [KERCKHOFFS, undefined],
    ])
  })
})

describe("upgrade (D26)", () => {
  it(
    "opens a lesson stored at Warm up at Guess first, after a session's stored reviews, with no lead-in added",
    async () => {
      lesson1Done([KERCKHOFFS])
      putLesson(db, ENC, L2, { at, position: { step: "warmup", index: 1 } })
      // A session stored in its reviews before v1.4: no `leadIn` on its items.
      const id = randomUUID()
      db.insert(session)
        .values({
          id,
          kind: "standard",
          minutes: 15,
          courseId: ENC,
          reviewQueue: [
            {
              courseId: ENC,
              conceptId: KERCKHOFFS,
              version: { kind: "prompt", index: 0 },
            },
          ],
          position: { unit: "reviews", index: 0 },
          startedAt: at,
        })
        .run()
      const lesson = await finishReviews(id)
      expect(queue(id)).toHaveLength(1)
      expect(lesson.expected.lesson).toEqual({ step: "guess", index: 0 })
      // The one regular review counts.
      expect(reviewsAnsweredOn(db, DAY)).toBe(1)
    },
    LONG
  )

  it("refuses an old tab's warmup-next and a new warm-up draft, writing nothing", async () => {
    lesson1Done()
    putLesson(db, ENC, L2, { at, position: { step: "guess", index: 0 } })
    const { id } = await startNewSession({
      kind: "standard",
      courseId: ENC,
      keepGoing: true,
    })
    const view = await getPlayerUnit(id)
    const before = {
      lessons: db.select().from(lessonProgress).all(),
      attempts: db.select().from(attempt).all(),
      shownUp: db.select().from(shownUpDay).all(),
    }
    await expect(
      send(id, view, { kind: "warmup-next" } as unknown as PlayerEvent)
    ).rejects.toThrow()
    await expect(
      saveDraftText({
        key: `warmup:${ENC}:${L2}:${SHARED}`,
        text: "x",
        updatedAt: 1,
      })
    ).rejects.toThrow(/draft/)
    expect({
      lessons: db.select().from(lessonProgress).all(),
      attempts: db.select().from(attempt).all(),
      shownUp: db.select().from(shownUpDay).all(),
    }).toEqual(before)
    expect(db.select().from(draft).all()).toEqual([])
  })
})

describe("time", () => {
  it(
    "lets the lead-in finish when time runs out during it, then ends without starting the lesson (D25)",
    async () => {
      lesson1Done()
      const { id } = await startNewSession({ kind: "standard", courseId: ENC })
      expect(queue(id)).toHaveLength(3)
      // 15 minutes are used during the first lead-in review.
      for (let i = 0; i < 3; i++) {
        const view = await getPlayerUnit(id)
        expect(view.unit.kind).toBe("reviews")
        await send(id, view, rate("remembered"), 15 * 60_000)
        await send(
          id,
          await getPlayerUnit(id),
          { kind: "answer-next" },
          15 * 60_000
        )
      }
      const end = await getPlayerUnit(id)
      expect(end.expected.session.unit).toBe("end")
      expect(
        db
          .select()
          .from(lessonProgress)
          .all()
          .some((r) => r.lessonId === L2)
      ).toBe(false)
    },
    LONG
  )
})
