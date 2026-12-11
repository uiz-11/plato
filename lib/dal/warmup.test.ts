import { randomUUID } from "node:crypto"

import { and, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { getRenderedLesson } from "@/lib/content/render"
import type { Db } from "@/lib/db/client"
import { attempt, lessonProgress, session } from "@/lib/db/schema"
import { EST } from "@/lib/engine/constants"
import type { AttemptContext, LessonPosition } from "@/lib/engine/types"
import { ENC, LEAP, putLesson, setNow, setupDal } from "@/test/dal"

import { loadCourseState } from "./load"
import {
  applyPlayerEvent,
  getPlayerUnit,
  lessonEstimate,
  type PlayerView,
  warmupDraftKey,
} from "./player"

// v1.3 T008: Warm up skips concepts reviewed earlier in the session
// (FR-013, SC-005, D35–D38).

// Content memoized as in production, so the sweep's 500 loads stay fast.
// Every test here reads the same fixture content.
vi.mock("@/lib/content/memo", () => {
  const cache = new Map<string, unknown>()
  return {
    memo: <T>(key: string, load: () => T): T => {
      if (!cache.has(key)) cache.set(key, load())
      return cache.get(key) as T
    },
    clearMemo: () => {},
  }
})

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

let db: Db
let close: () => void
let at: number
const DAY = "2026-11-24"
const SOURCE = "symmetric-ciphers"
const TARGET = "hash-functions"
// The source lesson's concepts, in authored order.
const [SHARED, KERCKHOFFS, KEY_LENGTH] = [
  "c-shared-key",
  "c-kerckhoffs",
  "c-key-length",
]

beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow(`${DAY}T12:00:00Z`)
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

/** An open session at `lessonId` of `courseId`. */
function openSession(lessonId = TARGET, courseId = ENC): string {
  const id = randomUUID()
  db.insert(session)
    .values({
      id,
      kind: "standard",
      minutes: 15,
      courseId,
      position: { unit: "lesson", lessonId },
      startedAt: at,
    })
    .run()
  return id
}

/** An answered attempt in `sessionId`. */
function answered(
  sessionId: string,
  conceptId: string,
  opts: { context?: AttemptContext; courseId?: string; isRetry?: boolean } = {}
) {
  db.insert(attempt)
    .values({
      id: randomUUID(),
      sessionId,
      context: opts.context ?? "review",
      courseId: opts.courseId ?? ENC,
      conceptId,
      grade: "remembered",
      isRetry: opts.isRetry ?? false,
      day: DAY,
      answeredAt: at,
    })
    .run()
}

/**
 * Each concept's first recall prompt, as the warm-up unit renders it, with
 * its answer box's draft key for the lesson being started (v1.3 D59).
 */
function rendered(lessonId: string, conceptIds: string[], target = TARGET) {
  const r = getRenderedLesson(ENC, lessonId)!
  return conceptIds.map((id) => ({
    ...r.concepts[id]![0],
    draftKey: warmupDraftKey(ENC, target, id),
  }))
}

const lessonRow = (lessonId = TARGET) =>
  db
    .select()
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.courseId, ENC),
        eq(lessonProgress.lessonId, lessonId)
      )
    )
    .get()

function warmupOf(view: PlayerView) {
  if (view.unit.kind !== "warmup") throw new Error(view.unit.kind)
  return view.unit
}

function sourceDone() {
  putLesson(db, ENC, SOURCE, { at: at - 864e5, day: "2026-11-23" })
}

describe("warm-up prompts in a session (v1.3 D35, D36)", () => {
  it("skips a concept reviewed in the session", async () => {
    sourceDone()
    const id = openSession()
    answered(id, KERCKHOFFS)
    const view = await getPlayerUnit(id)
    expect(view.frame.steps).toMatchObject({
      current: "warmup",
      hasWarmup: true,
    })
    const unit = warmupOf(view)
    expect(unit.index).toBe(0)
    expect(unit.prompts).toEqual(rendered(SOURCE, [SHARED, KEY_LENGTH]))
  })

  it("counts only the session's review attempts in this course", async () => {
    sourceDone()
    const id = openSession()
    // Warm-up rows in this session, a review in another course with the
    // same concept id, and a review in another session: none count.
    for (const c of [SHARED, KERCKHOFFS, KEY_LENGTH])
      answered(id, c, { context: "warmup" })
    answered(id, KERCKHOFFS, { courseId: LEAP })
    answered(randomUUID(), SHARED)
    const unit = warmupOf(await getPlayerUnit(id))
    expect(unit.prompts).toEqual(
      rendered(SOURCE, [SHARED, KERCKHOFFS, KEY_LENGTH])
    )
  })

  it("with every concept reviewed, starts at Guess first with no warm-up", async () => {
    sourceDone()
    const id = openSession()
    answered(id, SHARED)
    answered(id, KERCKHOFFS)
    answered(id, KERCKHOFFS, { isRetry: true })
    answered(id, KEY_LENGTH)
    const view = await getPlayerUnit(id)
    expect(view.frame.steps).toEqual({
      lessonId: TARGET,
      current: "guess",
      hasWarmup: false,
    })
    expect(view.unit.kind).toBe("guess")
    expect(view.expected.lesson).toEqual({ step: "guess", index: 0 })
    expect(lessonRow()!.position).toEqual({ step: "guess", index: 0 })
  })

  it("the lesson estimate counts only the prompts that show", () => {
    sourceDone()
    const id = openSession()
    const estimate = () =>
      lessonEstimate(db, loadCourseState(db, ENC)!, TARGET, id)
    const full = estimate()
    expect(full).toBe(3 * EST.warmupPrompt)
    answered(id, KEY_LENGTH)
    expect(full - estimate()).toBe(1 * EST.warmupPrompt)
    answered(id, SHARED)
    expect(full - estimate()).toBe(2 * EST.warmupPrompt)
    // None left: the first budget unit is Guess first.
    answered(id, KERCKHOFFS)
    const { lesson } = loadCourseState(db, ENC)!.loaded.lessonsById.get(TARGET)!
    expect(estimate()).toBe(lesson.guesses.length * EST.guess)
  })
})

describe("a warm-up left by an earlier session (v1.3 D37)", () => {
  const warmupAt = (index: number): LessonPosition => ({
    step: "warmup",
    index,
  })

  function leftAt(index: number) {
    sourceDone()
    putLesson(db, ENC, TARGET, {
      at: at - 864e5,
      position: warmupAt(index),
      lastSessionId: "earlier",
    })
  }

  it("starts again from the first prompt left for this session", async () => {
    leftAt(2)
    const id = openSession()
    answered(id, SHARED)
    answered(id, KEY_LENGTH)
    const view = await getPlayerUnit(id)
    const unit = warmupOf(view)
    expect(unit.index).toBe(0)
    expect(unit.prompts).toEqual(rendered(SOURCE, [KERCKHOFFS]))
    expect(lessonRow()!.position).toEqual(warmupAt(0))
    expect(lessonRow()!.lastSessionId).toBe(id)

    // A reload stays there.
    const again = await getPlayerUnit(id)
    expect(warmupOf(again).index).toBe(0)
    expect(again.expected.lesson).toEqual(warmupAt(0))

    // Its one prompt done, Guess first comes next, not skipped.
    await applyPlayerEvent(id, {
      id: randomUUID(),
      expected: again.expected,
      activeMs: 1000,
      event: { kind: "warmup-next" },
    })
    expect(lessonRow()!.position).toEqual({ step: "guess", index: 0 })
    const guess = await getPlayerUnit(id)
    expect(guess.unit).toMatchObject({ kind: "guess", index: 0 })
    expect(
      db
        .select()
        .from(attempt)
        .where(eq(attempt.context, "warmup"))
        .all()
        .map((r) => r.conceptId)
    ).toEqual([KERCKHOFFS])
  })

  it("starts at Guess first when no prompt is left", async () => {
    leftAt(2)
    const id = openSession()
    for (const c of [SHARED, KERCKHOFFS, KEY_LENGTH]) answered(id, c)
    const view = await getPlayerUnit(id)
    expect(view.unit).toMatchObject({ kind: "guess", index: 0 })
    expect(view.frame.steps).toMatchObject({
      current: "guess",
      hasWarmup: false,
    })
    expect(lessonRow()!.position).toEqual({ step: "guess", index: 0 })
    const again = await getPlayerUnit(id)
    expect(again.unit).toMatchObject({ kind: "guess", index: 0 })
  })
})

// --- SC-005 sweep (v1.3 D38) --------------------------------------------------

/** mulberry32: a small seeded generator, so a failure can be replayed. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe("SC-005: no concept is both reviewed and warmed up in a session", () => {
  it("holds over 500 generated sessions", async () => {
    const SEED = 20261210
    const SESSIONS = 500
    const random = rng(SEED)
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)]!
    const cp = loadCourseState(db, ENC)!
    const lessons = cp.loaded.lessons.map((l) => l.lesson)
    const concepts = lessons.flatMap((l) => l.concepts.map((c) => c.id))
    const leapConcepts = loadCourseState(db, LEAP)!.loaded.lessons.flatMap(
      (l) => l.lesson.concepts.map((c) => c.id)
    )
    const counts = { sessions: 0, skipped: 0, shorter: 0, none: 0 }

    for (let n = 0; n < SESSIONS; n++) {
      db.delete(attempt).run()
      db.delete(lessonProgress).run()
      db.delete(session).run()

      // A target lesson and one to three other lessons completed, the
      // source being the one completed last (distinct times, no ties).
      const target = pick(lessons).id
      const others = lessons.map((l) => l.id).filter((id) => id !== target)
      const done = others.filter(() => random() < 0.5)
      if (done.length === 0) done.push(pick(others))
      const order = [...done].sort(() => random() - 0.5)
      order.forEach((id, i) =>
        putLesson(db, ENC, id, { at: at - (order.length - i) * 864e5 })
      )
      const source = order[order.length - 1]!

      // Random answered reviews in the course, retries included, plus rows
      // that must not count.
      const id = openSession(target)
      const reviewed = new Set<string>()
      const reviews = Math.floor(random() * 6)
      for (let i = 0; i < reviews; i++) {
        const c = pick(concepts)
        answered(id, c, { isRetry: reviewed.has(c) })
        reviewed.add(c)
      }
      if (random() < 0.5) answered(id, pick(concepts), { context: "warmup" })
      if (random() < 0.5) answered(randomUUID(), pick(concepts))
      if (random() < 0.5) answered(id, pick(leapConcepts), { courseId: LEAP })

      // The reference: the source's concepts in authored order, less this
      // session's reviews, the first three.
      const authored = lessons
        .find((l) => l.id === source)!
        .concepts.map((c) => c.id)
      const expected = authored.filter((c) => !reviewed.has(c)).slice(0, 3)
      const firstThree = authored.slice(0, 3)
      const skipped = firstThree.filter((c) => reviewed.has(c)).length

      const view = await getPlayerUnit(id)
      counts.sessions++
      if (expected.length === 0) {
        expect(view.unit.kind).toBe("guess")
        expect(view.frame.steps).toMatchObject({ hasWarmup: false })
        counts.none++
      } else {
        const unit = warmupOf(view)
        // Which concept each shown prompt asks.
        const r = getRenderedLesson(ENC, source)!
        const shown = unit.prompts.map((p) => {
          const c = authored.find(
            (c) =>
              JSON.stringify({ ...r.concepts[c]![0], draftKey: p.draftKey }) ===
              JSON.stringify(p)
          )
          if (!c) throw new Error("A prompt from outside the source lesson")
          return c
        })
        for (const c of shown) expect(reviewed.has(c)).toBe(false)
        expect(shown).toEqual(expected)
        if (expected.length < Math.min(3, authored.length)) counts.shorter++
      }
      if (skipped > 0) counts.skipped++
    }

    console.log(`SC-005 sweep: seed ${SEED}`, counts)
    expect(counts.sessions).toBe(SESSIONS)
    expect(counts.skipped).toBeGreaterThanOrEqual(100)
  })
})
