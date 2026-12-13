import { randomUUID } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import { attempt, conceptSchedule } from "@/lib/db/schema"
import type { Exercise } from "@/lib/content/schema"
import type { ExerciseResponse } from "@/lib/engine/marking"
import type { PlayerEvent } from "@/lib/engine/player"
import { ENC, LEAP, setNow, setupDal } from "@/test/dal"

import {
  applyPlayerEvent,
  getPlayerUnit,
  type ExerciseItemView,
  type PlayerView,
} from "./player"
import { startNewSession } from "./sessions"

// Golden schedule (v1.5 T007): the same fixed answers over 60 days of a
// simulated clock, driven through the real player, must leave every
// concept's `concept_schedule` rows as v1.4 did. The golden file was recorded
// on v1.4 code; regenerate only on purpose, with `UPDATE_GOLDEN=1`.

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

const GOLDEN = join(__dirname, "schedule-golden.json")
const START = Date.parse("2026-11-24T00:00:00Z")
const DAYS = 60
const DAY_MS = 864e5

let db: Db
let close: () => void

beforeEach(() => {
  ;({ db, close } = setupDal())
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

/**
 * The fixed answers: a cycle of outcomes, so reviews, Recall and checkpoints
 * are answered right, wrong, unsure and guessed in a set order.
 */
type Outcome = { right: boolean; confidence: "sure" | "not_sure" | "guess" }
const OUTCOMES: Outcome[] = [
  { right: true, confidence: "sure" },
  { right: false, confidence: "sure" },
  { right: true, confidence: "not_sure" },
  { right: true, confidence: "sure" },
  { right: false, confidence: "not_sure" },
  { right: true, confidence: "guess" },
  { right: true, confidence: "sure" },
]
const GRADES = ["remembered", "forgot", "partly", "remembered"] as const
const RATINGS = ["right", "not", "partly", "right"] as const

function driver() {
  let n = 0
  const next = () => n++

  function response(
    e: Exercise,
    right: boolean,
    context: "recall" | "other",
    k: number
  ): ExerciseResponse {
    switch (e.type) {
      case "mc":
      case "scenario": {
        const wrong = e.options.find((o) => o.id !== e.correct)!
        return { type: e.type, optionId: right ? e.correct : wrong.id }
      }
      case "fill":
        return { type: "fill", text: right ? e.accepted[0] : "not it" }
      case "spot": {
        const wrong = e.fixes.find((f) => f.id !== e.correctFix)!
        return {
          type: "spot",
          sentenceId: e.faulty,
          fixId: right ? e.correctFix : wrong.id,
        }
      }
      case "short":
        if (context === "recall")
          return { type: "short", text: "my answer", rating: RATINGS[k % 4] }
        return {
          type: "short",
          text: "my answer",
          ticked: [[0, 1, 2, 3], [], [0]][k % 3].filter(
            (i) => i < e.checklist.length
          ),
        }
    }
  }

  function exerciseAnswer(
    item: ExerciseItemView,
    context: "recall" | "other"
  ): PlayerEvent {
    const k = next()
    const o = OUTCOMES[k % OUTCOMES.length]
    const e = item.exercise
    return {
      kind: "answer",
      answer: {
        kind: "exercise",
        response: response(e, o.right, context, k),
        confidence: e.type === "short" ? null : o.confidence,
      },
    }
  }

  /** The event the learner sends on this view, or null when it is over. */
  function eventFor(view: PlayerView): PlayerEvent | null {
    const u = view.unit
    switch (u.kind) {
      case "summary":
        return null
      case "course-complete":
        return { kind: "continue" }
      case "guess":
        return {
          kind: "guess-lock",
          optionId: u.guesses[u.index].options[next() % 2].id,
        }
      case "read":
        return { kind: "read-done", recall: "now" }
      case "recall-write-tick": {
        if (u.phase === "write")
          return { kind: "recall-write", text: "what I remember" }
        const k = next()
        // Tick all, all but the last, or none, in turn.
        const ids = u.concepts.map((c) => c.id)
        const ticked = [ids, ids.slice(0, -1), []][k % 3]
        return { kind: "recall-tick", ticked }
      }
      case "reviews": {
        if (u.answered) return { kind: "answer-next" }
        const item = u.items[u.index]
        if (item.version.kind === "prompt")
          return {
            kind: "answer",
            answer: { kind: "rating", grade: GRADES[next() % GRADES.length] },
          }
        return exerciseAnswer(item.version, "other")
      }
      case "recall-exercises": {
        if (u.stage === "done") return { kind: "continue" }
        if (u.answered) return { kind: "answer-next" }
        return exerciseAnswer(u.items[u.index], "recall")
      }
      case "checkpoint": {
        if (u.result) return { kind: "continue" }
        if (u.answered) return { kind: "answer-next" }
        return exerciseAnswer(u.items[u.index], "other")
      }
    }
  }

  /** Plays one standard session on `courseId` until it ends. */
  async function play(courseId: string, dayStart: number) {
    let at = dayStart
    setNow(new Date(at).toISOString())
    const { id } = await startNewSession({ kind: "standard", courseId })
    let activeMs = 0
    for (let step = 0; step < 400; step++) {
      const view = await getPlayerUnit(id)
      const event = eventFor(view)
      if (!event) return
      at += 20_000
      activeMs += 20_000
      setNow(new Date(at).toISOString())
      const result = await applyPlayerEvent(id, {
        id: randomUUID(),
        expected: view.expected,
        activeMs,
        event,
      })
      if (!result.ok)
        throw new Error(
          `Refused on ${view.unit.kind}: ${JSON.stringify(result)}`
        )
    }
    throw new Error(`Session ${id} did not end`)
  }

  return { play }
}

const COLUMNS = [
  "courseId",
  "conceptId",
  "lessonDay",
  "dueDay",
  "intervalDays",
  "ease",
  "lastEventDay",
  "laterDayReviews",
  "lastGrade",
  "versionCursor",
] as const

type Golden = {
  columns: readonly string[]
  days: Record<string, unknown[][]>
}

/** One row per line, so a difference reads as a line in a diff. */
function format(g: Golden): string {
  const days = Object.entries(g.days)
    .map(
      ([day, rows]) =>
        `    ${JSON.stringify(day)}: [\n${rows
          .map((r) => `      ${JSON.stringify(r)}`)
          .join(",\n")}\n    ]`
    )
    .join(",\n")
  return `{\n  "columns": ${JSON.stringify(g.columns)},\n  "days": {\n${days}\n  }\n}\n`
}

describe("the schedule over 60 days (golden, recorded on v1.4)", () => {
  it("leaves every concept_schedule row as v1.4 did", async () => {
    const { play } = driver()
    const recorded: Golden = { columns: COLUMNS, days: {} }
    for (let d = 0; d < DAYS; d++) {
      const dayStart = START + d * DAY_MS + 9 * 3600_000
      await play(ENC, dayStart)
      await play(LEAP, dayStart + 3 * 3600_000)
      const day = new Date(START + d * DAY_MS).toISOString().slice(0, 10)
      recorded.days[day] = db
        .select()
        .from(conceptSchedule)
        .all()
        .sort(
          (a, b) =>
            a.courseId.localeCompare(b.courseId) ||
            a.conceptId.localeCompare(b.conceptId)
        )
        .map((r) => COLUMNS.map((c) => r[c]))
    }

    // The run covers what the golden is for: several concepts over completed
    // lessons, every review grade, and both courses' checkpoints done.
    const last = Object.values(recorded.days).at(-1)!
    expect(last.length).toBeGreaterThan(10)
    const grades = new Set(
      db
        .select()
        .from(attempt)
        .all()
        .map((a) => a.grade)
    )
    expect([...grades].sort()).toEqual(["forgot", "partly", "remembered"])
    const checkpoints = db
      .select()
      .from(attempt)
      .all()
      .filter((a) => a.context === "checkpoint")
    expect(new Set(checkpoints.map((a) => a.courseId))).toEqual(
      new Set([ENC, LEAP])
    )

    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(GOLDEN)) {
      writeFileSync(GOLDEN, format(recorded))
      if (process.env.UPDATE_GOLDEN !== "1")
        throw new Error(`No golden file: wrote ${GOLDEN}; check it in`)
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Golden
    expect(recorded.columns).toEqual(golden.columns)
    for (const [day, rows] of Object.entries(golden.days))
      expect({ day, rows: recorded.days[day] }).toEqual({ day, rows })
    expect(Object.keys(recorded.days)).toEqual(Object.keys(golden.days))
    // 120 sessions through the real player: about 70 s alone, and more than
    // 120 s in CI beside the other files. Splitting the courses or skipping
    // the player would no longer replay what v1.4 recorded.
  }, 600_000)
})
