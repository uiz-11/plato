import { randomUUID } from "node:crypto"
import { rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { stringify } from "yaml"

import { clearContentCache, getCourse } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import { attempt, conceptSchedule, session } from "@/lib/db/schema"
import { reviewVersions } from "@/lib/engine/schedule"
import type { ReviewQueueItem } from "@/lib/engine/session"
import { putLesson, putSchedule, setNow, setupDal } from "@/test/dal"
import { LESSONS, PARTIAL_ID as ENC, partialRoot } from "@/test/partial"

import { applyPlayerEvent, getPlayerUnit } from "./player"
import { startNewSession } from "./sessions"

// Affected exercises through the real player (v1.5 T004; FR-003; D31-D37): the
// fixture course with Lesson 1 built, and a `corrections.yaml` naming
// exercises of it, so the loader reads it (the other DAL suites load courses
// with no `built.json`, which have no corrections).

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

let db: Db
let close: () => void
let at: number
let root: string
const DAY = "2026-11-24"
const [L1] = LESSONS
const KEY_LENGTH = "c-key-length"
const KEY_LENGTH_REVIEW = "e-key-length-review"

beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow(`${DAY}T12:00:00Z`)
  root = partialRoot([L1])
  vi.stubEnv("PLATO_CONTENT_DIR", root)
  clearContentCache()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  close()
  rmSync(root, { recursive: true, force: true })
})

/** Writes `corrections.yaml` naming `exercises` of Lesson 1, found at `foundAt`. */
function correct(exercises: string[], foundAt: string) {
  writeFileSync(
    join(root, "courses", ENC, "corrections.yaml"),
    stringify({
      corrections: [
        {
          lesson: L1.id,
          passage: "there are only 25 useful shifts",
          right: "There are 25 useful shifts, and a computer tries them all.",
          source: "src-shannon",
          exercises,
          by: "lesson-symmetric-ciphers",
          at: foundAt,
        },
      ],
    })
  )
  clearContentCache()
}

const sessionRow = (id: string) =>
  db.select().from(session).where(eq(session.id, id)).get()!

const scheduleRows = () =>
  db
    .select()
    .from(conceptSchedule)
    .all()
    .sort((a, b) => a.conceptId.localeCompare(b.conceptId))

/** Lesson 1 done yesterday, `c-key-length` due, its cursor at the review exercise. */
function dueWithTheExerciseNext() {
  putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
  const lesson = getCourse(ENC)!.lessonsById.get(L1.id)!.lesson
  const versions = reviewVersions(lesson, KEY_LENGTH)
  const cursor = versions.findIndex(
    (v) => v.kind === "exercise" && v.exerciseId === KEY_LENGTH_REVIEW
  )
  expect(cursor).toBeGreaterThanOrEqual(0)
  putSchedule(db, ENC, KEY_LENGTH, {
    dueDay: DAY,
    lastEventDay: "2026-11-23",
    versionCursor: cursor,
  })
}

describe("a review block saved before the correction (D33)", () => {
  it("shows the affected exercise with the correction, and changes nothing when it is answered", async () => {
    dueWithTheExerciseNext()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const before = await getPlayerUnit(id)
    if (before.unit.kind !== "reviews") throw new Error("no review block")
    const first = before.unit.items[0].version
    expect(first.kind === "exercise" && first.exercise.id).toBe(
      KEY_LENGTH_REVIEW
    )
    // Unflagged, as saved.
    expect(first.kind === "exercise" && first.correction).toBeUndefined()
    const queue = sessionRow(id).reviewQueue as ReviewQueueItem[]
    const rows = scheduleRows()

    // The correction arrives before the learner answers.
    correct([KEY_LENGTH_REVIEW], "2026-11-24T08:00:00Z")
    const view = await getPlayerUnit(id)
    if (view.unit.kind !== "reviews") throw new Error("no review block")
    const item = view.unit.items[0].version
    if (item.kind !== "exercise") throw new Error("not the exercise")
    expect(item.correction?.number).toBe(1)

    // A wrong *Sure*: scored, it would move the schedule and requeue it.
    const exercise = item.exercise
    if (exercise.type !== "mc") throw new Error("not multiple choice")
    const wrong = exercise.options.find((o) => o.id !== exercise.correct)!
    const result = await applyPlayerEvent(id, {
      id: randomUUID(),
      expected: view.expected,
      activeMs: 1000,
      event: {
        kind: "answer",
        answer: {
          kind: "exercise",
          response: { type: "mc", optionId: wrong.id },
          confidence: "sure",
        },
      },
    })
    expect(result.ok).toBe(true)

    const attempts = db.select().from(attempt).all()
    expect(attempts.map((a) => [a.context, a.exerciseId])).toEqual([
      ["review", KEY_LENGTH_REVIEW],
    ])
    expect(scheduleRows()).toEqual(rows)
    expect(sessionRow(id).reviewQueue).toEqual(queue)
  })

  it("scores the same answer when no correction names the exercise", async () => {
    dueWithTheExerciseNext()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    const view = await getPlayerUnit(id)
    if (view.unit.kind !== "reviews") throw new Error("no review block")
    const item = view.unit.items[0].version
    if (item.kind !== "exercise" || item.exercise.type !== "mc")
      throw new Error("not multiple choice")
    const rows = scheduleRows()
    const wrong = item.exercise.options.find(
      (o) => o.id !== (item.exercise as { correct: string }).correct
    )!
    await applyPlayerEvent(id, {
      id: randomUUID(),
      expected: view.expected,
      activeMs: 1000,
      event: {
        kind: "answer",
        answer: {
          kind: "exercise",
          response: { type: "mc", optionId: wrong.id },
          confidence: "sure",
        },
      },
    })
    // The control: unaffected, the schedule moves.
    expect(scheduleRows()).not.toEqual(rows)
  })
})

/** Plays one session on the course, answering every review right; returns what it asked. */
async function playReviews(): Promise<string[]> {
  const { id } = await startNewSession({ kind: "standard", courseId: ENC })
  const asked: string[] = []
  for (let step = 0; step < 100; step++) {
    const view = await getPlayerUnit(id)
    const u = view.unit
    if (u.kind !== "reviews") return asked
    let event
    if (u.answered) event = { kind: "answer-next" as const }
    else {
      const v = u.items[u.index].version
      if (v.kind === "prompt") {
        asked.push(`${u.items[u.index].conceptId}:prompt`)
        event = {
          kind: "answer" as const,
          answer: { kind: "rating" as const, grade: "remembered" as const },
        }
      } else {
        asked.push(`${u.items[u.index].conceptId}:${v.exercise.id}`)
        const e = v.exercise
        const response =
          e.type === "mc" || e.type === "scenario"
            ? { type: e.type, optionId: e.correct }
            : e.type === "fill"
              ? { type: "fill" as const, text: e.accepted[0] }
              : null
        if (!response) throw new Error(`unexpected ${e.type} in a review`)
        event = {
          kind: "answer" as const,
          answer: {
            kind: "exercise" as const,
            response,
            confidence: "sure" as const,
          },
        }
      }
    }
    const result = await applyPlayerEvent(id, {
      id: randomUUID(),
      expected: view.expected,
      activeMs: 1000,
      event,
    })
    if (!result.ok) throw new Error(JSON.stringify(result))
  }
  throw new Error("the block did not end")
}

describe("over 60 days of a simulated clock (D32)", () => {
  it("never asks an affected exercise in a review, and still reviews the concept with its other versions", async () => {
    const AFFECTED = ["e-key-length-review", "e-shared-key-review"]
    correct(AFFECTED, "2026-11-01T00:00:00Z")
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    for (const c of ["c-shared-key", "c-kerckhoffs", "c-key-length"])
      putSchedule(db, ENC, c, { dueDay: DAY, lastEventDay: "2026-11-23" })

    const asked: string[] = []
    for (let d = 0; d < 60; d++) {
      setNow(new Date(Date.parse(`${DAY}T09:00:00Z`) + d * 864e5).toISOString())
      asked.push(...(await playReviews()))
    }

    expect(
      asked.filter((a) => AFFECTED.some((e) => a.endsWith(`:${e}`)))
    ).toEqual([])
    // J (c-shared-key) has only its recall prompts left and K (c-key-length)
    // its other versions: both are still reviewed.
    for (const c of ["c-shared-key", "c-key-length"])
      expect(asked.filter((a) => a.startsWith(`${c}:`)).length).toBeGreaterThan(
        2
      )
    // The control: a concept no correction touches still gets its exercise.
    expect(asked).toContain("c-kerckhoffs:e-kerckhoffs-review")
  }, 120_000)
})
