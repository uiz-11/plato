// Rows of the v2 tables for tests (v2 D11): a subject with points, lessons in
// any state, what is on their pages, and calls left in any state. Only the
// test hook `/api/test/tutor` and tests call it.

import type { Db } from "@/lib/db/client"
import {
  entry,
  lesson,
  point,
  source,
  subject,
  tutorMemory,
  turn,
  type EntryKind,
  type LessonFailure,
  type TurnState,
} from "@/lib/db/schema"

export interface Seed {
  /** What the tutor knows about the learner, and its own notes. */
  memory?: {
    learner?: string
    notes?: string
    /** The lines the tutor wrote in each text (default: none). */
    learnerTutorLines?: string[]
    notesTutorLines?: string[]
  }
  subjects: {
    id: string
    name?: string | null
    leftOut?: string
    minutes?: number
    /** When it was last worked on, in ms after `at` (negative for earlier; D87). */
    lastWorkedAt?: number
    points?: {
      id: string
      text: string
      taughtDay?: string | null
      dueDay?: string | null
      lastGrade?: "remembered" | "partly" | "forgot" | null
      /** For a point taught before: its schedule (defaults make one due on `dueDay`). */
      intervalDays?: number
      ease?: number
      lastEventDay?: string
      lessonDay?: string
    }[]
    lessons?: {
      id: string
      number: number
      /** The meeting has no agreement yet. Default true. */
      agreed?: boolean
      started?: boolean
      /** Preparing is done (default); false leaves it to the worker (D115). */
      prepared?: boolean
      closed?: boolean
      ended?: boolean
      title?: string
      /** One fact, with a source of its own, for the lesson's first point. */
      material?: string
      note?: string
      /** Why the lesson's last call failed (default none). */
      failure?: LessonFailure | null
      /** The work after the lesson and the preparing, as T006 and T007 keep them (D115). */
      afterFailure?: LessonFailure | null
      afterRuns?: number
      afterRunning?: boolean
      prepareFailure?: LessonFailure | null
      prepareRuns?: number
      prepareRunning?: boolean
      turns?: { id: string; state: TurnState; taught?: string[] }[]
      entries?: {
        who: "tutor" | "learner"
        kind?: EntryKind
        text: string
        turn?: string
        point?: string
        /** The rest of the saved piece, such as a diagram's boxes and arrows. */
        body?: Record<string, unknown>
      }[]
    }[]
  }[]
}

const realNow = () => Date.now() // real clock: only tests call seedV2 without `at`

export function seedV2(db: Db, seed: Seed, at = realNow()): void {
  db.transaction((tx) => {
    for (const kind of ["learner", "notes"] as const) {
      const text = seed.memory?.[kind]
      if (text !== undefined)
        tx.insert(tutorMemory)
          .values({
            kind,
            text,
            tutorLines: JSON.stringify(
              seed.memory?.[`${kind}TutorLines`] ?? []
            ),
            updatedAt: at,
          })
          .onConflictDoUpdate({
            target: tutorMemory.kind,
            set: {
              text,
              tutorLines: JSON.stringify(
                seed.memory?.[`${kind}TutorLines`] ?? []
              ),
            },
          })
          .run()
    }
    for (const s of seed.subjects) {
      tx.insert(subject)
        .values({
          id: s.id,
          name: s.name ?? null,
          leftOut: s.leftOut ?? "",
          lessonMinutes: s.minutes ?? null,
          createdAt: at,
          lastWorkedAt: at + (s.lastWorkedAt ?? 0),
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
            dueDay: p.dueDay ?? null,
            lastGrade: p.lastGrade ?? null,
            ...(p.taughtDay
              ? {
                  intervalDays: p.intervalDays ?? 2,
                  ease: p.ease ?? 2.5,
                  lastEventDay: p.lastEventDay ?? p.taughtDay,
                  lessonDay: p.lessonDay ?? p.taughtDay,
                }
              : {}),
          })
          .run()
      for (const l of s.lessons ?? []) {
        const agreed = l.agreed ?? true
        if (l.material)
          tx.insert(source)
            .values({
              id: `src-${l.id}`,
              subjectId: s.id,
              url: `https://example.test/${l.id}`,
              title: `Source of ${l.id}`,
              text: l.material,
              passages: JSON.stringify([`Quote of ${l.material}`]),
              fetchedAt: at,
            })
            .run()
        tx.insert(lesson)
          .values({
            id: l.id,
            subjectId: s.id,
            number: l.number,
            title: l.title ?? null,
            material: l.material
              ? JSON.stringify({
                  facts: [
                    {
                      id: "f1",
                      point: s.points?.[0]?.id ?? "",
                      text: l.material,
                      source: `src-${l.id}`,
                      passage: 0,
                    },
                  ],
                  cautions: [],
                })
              : null,
            note: l.note ?? null,
            noteSavedAt: l.note ? at : null,
            agreedAt: agreed ? at : null,
            preparedAt: agreed && (l.prepared ?? true) ? at : null,
            startedAt: l.started ? at : null,
            closedAt: l.closed ? at : null,
            endedAt: l.ended ? at : null,
            lastHereAt: l.started ? at : null,
            failure: l.failure ?? null,
            afterFailure: l.afterFailure ?? null,
            afterRuns: l.afterRuns ?? 0,
            afterRunningAt: l.afterRunning ? at : null,
            prepareFailure: l.prepareFailure ?? null,
            prepareRuns: l.prepareRuns ?? 0,
            prepareRunningAt: l.prepareRunning ? at : null,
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
              taught: t.taught ? JSON.stringify(t.taught) : null,
              startedAt: at,
            })
            .run()
        for (const e of l.entries ?? [])
          tx.insert(entry)
            .values({
              lessonId: l.id,
              who: e.who,
              kind: e.kind ?? "text",
              body: JSON.stringify({ text: e.text, ...e.body }),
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
    for (const t of [entry, turn, lesson, point, subject, tutorMemory])
      tx.delete(t).run()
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
