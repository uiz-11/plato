// Rows of the v2 tables for tests (v2 D11): a subject with points, lessons in
// any state, what is on their pages, and calls left in any state. Only the
// test hook `/api/test/tutor` and tests call it.

import type { Db } from "@/lib/db/client"
import {
  entry,
  lesson,
  point,
  subject,
  turn,
  type EntryKind,
  type TurnState,
} from "@/lib/db/schema"

export interface Seed {
  subjects: {
    id: string
    name?: string | null
    points?: { id: string; text: string; taughtDay?: string | null }[]
    lessons?: {
      id: string
      number: number
      /** The meeting has no agreement yet. Default true. */
      agreed?: boolean
      started?: boolean
      closed?: boolean
      ended?: boolean
      turns?: { id: string; state: TurnState }[]
      entries?: {
        who: "tutor" | "learner"
        kind?: EntryKind
        text: string
        turn?: string
        point?: string
      }[]
    }[]
  }[]
}

const realNow = () => Date.now() // real clock: only tests call seedV2 without `at`

export function seedV2(db: Db, seed: Seed, at = realNow()): void {
  db.transaction((tx) => {
    for (const s of seed.subjects) {
      tx.insert(subject)
        .values({
          id: s.id,
          name: s.name ?? null,
          createdAt: at,
          lastWorkedAt: at,
        })
        .run()
      for (const [i, p] of (s.points ?? []).entries())
        tx.insert(point)
          .values({
            id: p.id,
            subjectId: s.id,
            position: i + 1,
            text: p.text,
            taughtDay: p.taughtDay ?? null,
          })
          .run()
      for (const l of s.lessons ?? []) {
        const agreed = l.agreed ?? true
        tx.insert(lesson)
          .values({
            id: l.id,
            subjectId: s.id,
            number: l.number,
            agreedAt: agreed ? at : null,
            startedAt: l.started ? at : null,
            closedAt: l.closed ? at : null,
            endedAt: l.ended ? at : null,
            lastHereAt: l.started ? at : null,
            createdAt: at,
          })
          .run()
        for (const [n, t] of (l.turns ?? []).entries())
          tx.insert(turn)
            .values({
              id: t.id,
              lessonId: l.id,
              seq: n + 1,
              state: t.state,
              startedAt: at,
            })
            .run()
        for (const e of l.entries ?? [])
          tx.insert(entry)
            .values({
              lessonId: l.id,
              who: e.who,
              kind: e.kind ?? "text",
              body: JSON.stringify({ text: e.text }),
              pointId: e.point ?? null,
              turnId: e.turn ?? null,
              createdAt: at,
            })
            .run()
      }
    }
  })
}

/** Empties the v2 tables, children first. */
export function resetV2(db: Db): void {
  db.transaction((tx) => {
    for (const t of [entry, turn, lesson, point, subject]) tx.delete(t).run()
  })
}

export function dump(db: Db) {
  const all = (t: string) =>
    db.$client.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()
  return Object.fromEntries(
    [
      "subject",
      "point",
      "lesson",
      "turn",
      "entry",
      "source",
      "tutor_memory",
    ].map((t) => [t, all(t)])
  )
}
