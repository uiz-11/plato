// The meeting and the outline (v2 plan: The meeting and the outline; decisions
// D69–D76). Framework-free apart from the database, so tests use their own.

import { randomUUID } from "node:crypto"

import { and, asc, desc, eq, isNull, max } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, lesson, point, subject } from "@/lib/db/schema"

import { copyOfMemory } from "./context"
import { wakeLesson } from "./events"
import { lastEntryId } from "../teacher/lessons"
import type { Piece } from "./pieces"

type OutlinePiece = Extract<Piece, { type: "outline" }>

export const MAX_NAME = 80
export const MIN_MINUTES = 1
export const MAX_MINUTES = 240

export interface Agreement {
  ok: boolean
  /** Why the tutor is told it was not taken, when it was not. */
  reason?: string
}

const bodyOf = (row: { body: string }) =>
  JSON.parse(row.body) as Record<string, unknown>

/** The text of the first point not yet taught: the lesson's title (D72). */
export function nextTitle(db: Db, subjectId: string): string | null {
  return (
    db
      .select({ text: point.text })
      .from(point)
      .where(and(eq(point.subjectId, subjectId), isNull(point.taughtDay)))
      .orderBy(asc(point.position))
      .get()?.text ?? null
  )
}

/** Names the subject; a name that is blank is ignored, a long one is cut (D70). */
export function setName(db: Db, subjectId: string, name: unknown): void {
  if (typeof name !== "string") return
  const clean = [...name.trim().replace(/\s+/g, " ")]
    .slice(0, MAX_NAME)
    .join("")
  if (!clean) return
  db.update(subject).set({ name: clean }).where(eq(subject.id, subjectId)).run()
}

/**
 * Changes the outline at once (D74): the points already taught stay, first and
 * in their order; the points of the new list follow, those the subject already
 * has keeping their ids. An untaught point left out is removed only if the
 * tutor was shown it (`shown` is the set made when the request was, kept for the whole reply); one it was
 * not shown stays, after the new list, in its order.
 */
export function changeOutline(
  db: Db,
  subjectId: string,
  piece: OutlinePiece,
  shown: Set<string>
): void {
  const added: string[] = []
  db.transaction((tx) => {
    const old = tx
      .select()
      .from(point)
      .where(eq(point.subjectId, subjectId))
      .orderBy(asc(point.position))
      .all()
    const used = new Set<string>()
    const listed = piece.points.map((text) => {
      const same = old.find((p) => !used.has(p.id) && p.text === text)
      if (same) used.add(same.id)
      return { text, same }
    })
    const keptTaught = old.filter((p) => p.taughtDay && !used.has(p.id))
    const unseen = old.filter(
      (p) => !p.taughtDay && !used.has(p.id) && !shown.has(p.id)
    )
    const drop = old.filter(
      (p) => !p.taughtDay && !used.has(p.id) && shown.has(p.id)
    )
    for (const p of drop) tx.delete(point).where(eq(point.id, p.id)).run()
    // Positions are unique: move all away first, then place.
    const keep = [
      ...keptTaught,
      ...listed.flatMap((l) => (l.same ? [l.same] : [])),
      ...unseen,
    ]
    for (const [i, p] of keep.entries())
      tx.update(point)
        .set({ position: 10_000 + i })
        .where(eq(point.id, p.id))
        .run()
    let position = 0
    for (const p of keptTaught)
      tx.update(point)
        .set({ position: ++position })
        .where(eq(point.id, p.id))
        .run()
    for (const l of listed) {
      position++
      if (l.same)
        tx.update(point).set({ position }).where(eq(point.id, l.same.id)).run()
      else {
        const id = randomUUID()
        tx.insert(point).values({ id, subjectId, position, text: l.text }).run()
        added.push(id)
      }
    }
    for (const p of unseen)
      tx.update(point)
        .set({ position: ++position })
        .where(eq(point.id, p.id))
        .run()
    tx.update(subject)
      .set({ leftOut: piece.left_out, lessonMinutes: minutesOf(piece.minutes) })
      .where(eq(subject.id, subjectId))
      .run()
  })
  // The tutor wrote the new points itself, so a second outline of the same
  // reply may drop them.
  for (const id of added) shown.add(id)
}

const minutesOf = (m: number) =>
  Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(m)))

/**
 * Whether the learner's last message agreed to an outline shown before it
 * (D71), and if it did, the lesson that was in its meeting begins: the points
 * join the outline, the lesson gets its title, and is started. `quote` is the
 * learner's exact words as the tutor gave them.
 */
export function agree(
  db: Db,
  lessonId: string,
  quote: unknown,
  at: number
): Agreement {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.agreedAt !== null)
    return { ok: false, reason: "The outline is already agreed" }
  const said = typeof quote === "string" ? quote.trim() : ""
  if (!said) return { ok: false, reason: "`agreed` has no words" }
  const lastLearner = db
    .select()
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), eq(entry.who, "learner")))
    .orderBy(desc(entry.id))
    .get()
  if (!lastLearner)
    return { ok: false, reason: "The learner has not said anything yet" }
  const outline = db
    .select()
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), eq(entry.kind, "outline")))
    .orderBy(desc(entry.id))
    .all()
    .find((e) => e.id < lastLearner.id)
  if (!outline)
    return {
      ok: false,
      reason: "No outline was shown before the learner's last message",
    }
  if (!String(bodyOf(lastLearner).text).includes(said))
    return {
      ok: false,
      reason: "The words in `agreed` are not in the learner's last message",
    }
  const shown = bodyOf(outline) as unknown as Omit<OutlinePiece, "type">
  db.transaction((tx) => {
    const at0 =
      tx
        .select({ m: max(point.position) })
        .from(point)
        .where(eq(point.subjectId, l.subjectId))
        .get()?.m ?? 0
    const have = new Set(
      tx
        .select({ text: point.text })
        .from(point)
        .where(eq(point.subjectId, l.subjectId))
        .all()
        .map((p) => p.text)
    )
    let position = at0
    for (const text of shown.points)
      if (!have.has(text)) {
        have.add(text)
        tx.insert(point)
          .values({
            id: randomUUID(),
            subjectId: l.subjectId,
            position: ++position,
            text,
          })
          .run()
      }
    tx.update(subject)
      .set({ leftOut: shown.left_out, lessonMinutes: minutesOf(shown.minutes) })
      .where(eq(subject.id, l.subjectId))
      .run()
    tx.update(lesson)
      .set({
        agreedAt: at,
        startedAt: at,
        lastHereAt: at,
        // The limit counts from here: the meeting's time and messages do not (D91).
        hereMs: 0,
        startEntryId: lastEntryId(tx as unknown as Db, lessonId),
        memoryCopy: copyOfMemory(tx as unknown as Db),
        title: nextTitle(tx as unknown as Db, l.subjectId),
      })
      .where(eq(lesson.id, lessonId))
      .run()
  })
  wakeLesson(lessonId)
  return { ok: true }
}

/**
 * The next lesson of a subject (D75). With every point taught, or none yet, it
 * starts as a meeting about what to learn next; with a point left it is agreed
 * from the start and titled by that point.
 */
export function openNextLesson(db: Db, subjectId: string, at: number): string {
  const number =
    (db
      .select({ m: max(lesson.number) })
      .from(lesson)
      .where(eq(lesson.subjectId, subjectId))
      .get()?.m ?? 0) + 1
  const title = nextTitle(db, subjectId)
  const id = randomUUID()
  db.insert(lesson)
    .values({
      id,
      subjectId,
      number,
      title,
      agreedAt: title === null ? null : at,
      createdAt: at,
    })
    .run()
  return id
}

/** A new subject, saved with the learner's first words and not before (D69). */
export function startSubject(
  db: Db,
  clientId: string,
  text: string,
  firstQuestion: string,
  at: number
): { lessonId: string; entryId: number; duplicate: boolean } {
  const hit = db
    .select({ id: entry.id, lessonId: entry.lessonId })
    .from(entry)
    .where(and(eq(entry.clientId, clientId), eq(entry.who, "learner")))
    .get()
  if (hit) return { lessonId: hit.lessonId, entryId: hit.id, duplicate: true }
  return db.transaction((tx) => {
    const subjectId = randomUUID()
    const lessonId = randomUUID()
    tx.insert(subject)
      .values({ id: subjectId, createdAt: at, lastWorkedAt: at })
      .run()
    tx.insert(lesson)
      .values({ id: lessonId, subjectId, number: 1, createdAt: at })
      .run()
    tx.insert(entry)
      .values({
        lessonId,
        who: "tutor",
        kind: "question",
        body: JSON.stringify({ text: firstQuestion }),
        createdAt: at,
      })
      .run()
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
    return { lessonId, entryId: row.id, duplicate: false }
  })
}
