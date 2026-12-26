// Reads and writes of a lesson's page (v2 plan: Data, A turn). Everything
// takes the database, so tests use their own.

import { and, asc, desc, eq, gt, isNull, max } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import {
  entry,
  lesson,
  point,
  subject,
  turn,
  type EntryKind,
  type LessonFailure,
} from "@/lib/db/schema"

import { citesOf } from "../tutor/material"
import { closeLookups } from "../tutor/lookups"
import { wakeLesson } from "../tutor/events"
import type { Cite } from "../tutor/page-state"
import type { Piece } from "../tutor/pieces"

export interface LessonState {
  writing: boolean
  /** The running call, or, with a failure, the call that failed. */
  callId: string | null
  failure: LessonFailure | null
  ended: boolean
  /** The tutor closed the lesson: leaving it takes the unsent text away (D96). */
  closed: boolean
  /** What the page's header is made of; it changes when the subject is named and the lesson starts (D77). */
  subjectName: string | null
  number: number
  started: boolean
  /** For each fact id of the material, the source number and what its panel shows (D125). */
  cites: Record<string, Cite>
}

export interface EntryEvent {
  id: number
  who: "tutor" | "learner"
  kind: EntryKind
  clientId: string | null
  [field: string]: unknown
}

/** Every lesson's id, for the pages' clean-up of drafts (v2.3 D48). */
export function lessonIds(db: Db): string[] {
  return db
    .select({ id: lesson.id })
    .from(lesson)
    .all()
    .map((l) => l.id)
}

/** Those of `ids` that are no lesson and no chat. */
export function goneOf(db: Db, ids: readonly string[]): string[] {
  const have = new Set(lessonIds(db))
  return ids.filter((id) => !have.has(id))
}

export function getLesson(db: Db, id: string) {
  return db.select().from(lesson).where(eq(lesson.id, id)).get() ?? null
}

export function readState(db: Db, lessonId: string): LessonState | null {
  const row = getLesson(db, lessonId)
  if (!row) return null
  const running = db
    .select({ id: turn.id })
    .from(turn)
    .where(and(eq(turn.lessonId, lessonId), eq(turn.state, "running")))
    .get()
  let callId = running?.id ?? null
  if (!callId && row.failure) callId = lastFailedTurn(db, lessonId)
  const name =
    db
      .select({ name: subject.name })
      .from(subject)
      .where(eq(subject.id, row.subjectId))
      .get()?.name ?? null
  return {
    subjectName: name,
    number: row.number,
    started: row.startedAt !== null,
    writing: running !== undefined,
    callId,
    failure: row.failure,
    ended: row.endedAt !== null,
    closed: row.closedAt !== null,
    cites: citesOf(db, lessonId),
  }
}

/** The id of the lesson's latest call, when that call failed. */
export function lastFailedTurn(db: Db, lessonId: string): string | null {
  const last = db
    .select({ id: turn.id, state: turn.state })
    .from(turn)
    .where(eq(turn.lessonId, lessonId))
    .orderBy(desc(turn.seq))
    .get()
  return last?.state === "failed" ? last.id : null
}

/**
 * An entry as the page gets it. The tutor's first question of a subject is
 * saved in English, as a question with no turn (v2 D68); `own` marks it, so
 * the page shows it from the word list in the page's language (v2.1 D33).
 * The saved text and what the tutor is given are not touched.
 */
export function toEvent(row: typeof entry.$inferSelect): EntryEvent {
  const body = JSON.parse(row.body) as Record<string, unknown>
  const own =
    row.who === "tutor" && row.kind === "question" && row.turnId === null
  return {
    ...body,
    ...(own ? { own: true } : {}),
    id: row.id,
    who: row.who,
    kind: row.kind,
    clientId: row.clientId,
  }
}

/** The lesson's entries with an id above `after`, oldest first (D3). */
export function entriesAfter(
  db: Db,
  lessonId: string,
  after: number
): EntryEvent[] {
  return db
    .select()
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), gt(entry.id, after)))
    .orderBy(asc(entry.id))
    .all()
    .map(toEvent)
}

export function pointIdsOf(db: Db, subjectId: string): Set<string> {
  return new Set(
    db
      .select({ id: point.id })
      .from(point)
      .where(eq(point.subjectId, subjectId))
      .all()
      .map((p) => p.id)
  )
}

/** Saves one checked piece of the tutor's, then wakes the streams (D3). */
export function saveTutorPiece(
  db: Db,
  lessonId: string,
  turnId: string,
  piece: Piece,
  at: number,
  /** Saved in the same transaction, such as the facts the piece cites. */
  also?: (tx: Db) => void
): number {
  const { type, point: pointId, ...rest } = piece
  const id = db.transaction((tx) => {
    also?.(tx as unknown as Db)
    return tx
      .insert(entry)
      .values({
        lessonId,
        who: "tutor",
        kind: type,
        body: JSON.stringify(rest),
        pointId: pointId ?? null,
        turnId,
        createdAt: at,
      })
      .returning({ id: entry.id })
      .get()
  }).id
  wakeLesson(lessonId)
  return id
}

export function lastEntryId(db: Db, lessonId: string): number {
  return (
    db
      .select({ m: max(entry.id) })
      .from(entry)
      .where(eq(entry.lessonId, lessonId))
      .get()?.m ?? 0
  )
}

/** The learner's entry with this page id, if it was saved. */
export function entryByClientId(db: Db, lessonId: string, clientId: string) {
  return (
    db
      .select()
      .from(entry)
      .where(and(eq(entry.lessonId, lessonId), eq(entry.clientId, clientId)))
      .get() ?? null
  )
}

export function saveLearnerWords(
  db: Db,
  lessonId: string,
  clientId: string,
  text: string,
  at: number
): number {
  const id = db.transaction((tx) => {
    const row = tx
      .insert(entry)
      .values({
        lessonId,
        who: "learner",
        kind: "text",
        body: JSON.stringify({ text }),
        clientId,
        createdAt: at,
      })
      .returning({ id: entry.id })
      .get()
    const l = tx.select().from(lesson).where(eq(lesson.id, lessonId)).get()
    if (l)
      tx.update(subject)
        .set({ lastWorkedAt: at })
        .where(eq(subject.id, l.subjectId))
        .run()
    return row.id
  })
  wakeLesson(lessonId)
  return id
}

export function setFailure(
  db: Db,
  lessonId: string,
  failure: LessonFailure | null
): void {
  db.update(lesson).set({ failure }).where(eq(lesson.id, lessonId)).run()
}

/** Marks every call left `running` by a dead process (D13). Returns how many. */
export function failOrphans(
  db: Db,
  alive: ReadonlySet<string>,
  at: number
): number {
  const rows = db
    .select({
      id: turn.id,
      lessonId: turn.lessonId,
      sessionId: lesson.sessionId,
    })
    .from(turn)
    .innerJoin(lesson, eq(turn.lessonId, lesson.id))
    .where(eq(turn.state, "running"))
    .all()
    .filter((r) => !alive.has(r.id))
  for (const r of rows) {
    db.transaction((tx) => {
      tx.update(turn)
        .set({
          state: "failed",
          // A chat says whether anything of the answer is there (v3 D48).
          failure:
            r.sessionId !== null &&
            !tx
              .select({ id: entry.id })
              .from(entry)
              .where(eq(entry.turnId, r.id))
              .get()
              ? "could_not_reply"
              : "could_not_finish",
          reason: "restart",
          endedAt: at,
        })
        .where(and(eq(turn.id, r.id), eq(turn.state, "running")))
        .run()
      closeLookups(tx as unknown as Db, r.id, "restart", at)
      if (r.sessionId === null)
        tx.update(lesson)
          .set({ failure: "could_not_finish" })
          .where(eq(lesson.id, r.lessonId))
          .run()
    })
    wakeLesson(r.lessonId)
  }
  return rows.length
}

/** The lesson of this id; a chat's row is not one (v3 D43). */
export function oldLesson(db: Db, id: string) {
  const row = getLesson(db, id)
  return row && row.sessionId === null ? row : null
}

/** An unended lesson of this id exists. */
export function isUnended(db: Db, lessonId: string): boolean {
  return (
    db
      .select({ id: lesson.id })
      .from(lesson)
      .where(and(eq(lesson.id, lessonId), isNull(lesson.endedAt)))
      .get() !== undefined
  )
}

export const countRows = (db: Db, table: "entry" | "turn" | "lesson") =>
  (
    db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
      n: number
    }
  ).n

export const entryCount = (db: Db, lessonId: string): number =>
  (
    db.$client
      .prepare("SELECT count(*) AS n FROM entry WHERE lesson_id = ?")
      .get(lessonId) as { n: number }
  ).n
