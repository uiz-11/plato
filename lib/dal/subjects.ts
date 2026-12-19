import "server-only"

// What Today, the subject's page, a note and the whole page of an ended
// lesson are drawn from (v2 plan: Today, the subject and Settings; decisions
// D80 to D88).

import { asc, desc, eq } from "drizzle-orm"

import { today } from "@/lib/clock"
import { lesson, point, subject } from "@/lib/db/schema"
import { daysBetween } from "@/lib/engine/day"
import { tutorDeps } from "@/lib/tutor/app"
import { decideAll } from "@/lib/tutor/ending"
import { entriesAfter, readState, type EntryEvent } from "@/lib/tutor/lessons"
import { NO_QUESTION, type Note } from "@/lib/tutor/note"
import type { Cite } from "@/lib/tutor/page-state"
import { subjectBlock, subjectIds, type SubjectBlock } from "@/lib/tutor/today"

/**
 * The app's deps, with every lesson whose time has passed ended first, as at
 * the worker's look (D93): the minute's refresh then shows it (D86).
 */
function looked() {
  const deps = tutorDeps()
  decideAll(deps)
  return deps
}

export interface TodayData {
  connected: boolean
  blocks: SubjectBlock[]
}

export function getToday(): TodayData {
  const deps = looked()
  const at = deps.now()
  return {
    connected: deps.connection.activeRegistrationId() !== null,
    blocks: subjectIds(deps.db).flatMap(
      (id) => subjectBlock(deps.db, id, at) ?? []
    ),
  }
}

export interface NoteRow {
  lessonId: string
  title: string
  number: number
  /** "Today", "Yesterday" or the date it ended. */
  when: string
  saved: boolean
  /** The note's work stopped (D111). */
  failed: boolean
}

export interface SubjectPageData {
  connected: boolean
  block: SubjectBlock
  points: { id: string; text: string; taught: boolean }[]
  leftOut: string
  notes: NoteRow[]
}

/** When a lesson ended, as the notes list says it (wireframes D). */
function whenLabel(endedAt: number, now: number): string {
  const days = daysBetween(today(endedAt), today(now))
  if (days === 0) return "Today"
  if (days === 1) return "Yesterday"
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${today(endedAt)}T00:00:00Z`))
}

const lessonName = (l: { title: string | null; number: number }) =>
  l.title ?? `Lesson ${l.number}`

export function getSubjectPage(subjectId: string): SubjectPageData | null {
  const deps = looked()
  const { db } = deps
  const at = deps.now()
  const s = db.select().from(subject).where(eq(subject.id, subjectId)).get()
  const block = s && subjectBlock(db, subjectId, at)
  if (!s || !block) return null
  const points = db
    .select()
    .from(point)
    .where(eq(point.subjectId, subjectId))
    .orderBy(asc(point.position))
    .all()
  // Newest first; an ended lesson without its note has a row too (D88).
  const notes = db
    .select()
    .from(lesson)
    .where(eq(lesson.subjectId, subjectId))
    .orderBy(desc(lesson.number))
    .all()
    .filter((l) => l.endedAt !== null)
    .map((l) => ({
      lessonId: l.id,
      title: lessonName(l),
      number: l.number,
      when: whenLabel(l.endedAt!, at),
      saved: l.noteSavedAt !== null,
      failed: l.afterFailure !== null,
    }))
  return {
    connected: deps.connection.activeRegistrationId() !== null,
    block,
    // The tick reads the saved mark alone (plan: Today, the subject and Settings).
    points: points.map((p) => ({
      id: p.id,
      text: p.text,
      taught: p.taughtDay !== null,
    })),
    leftOut: s.leftOut,
    notes,
  }
}

/** An ended lesson of this subject, or null: anything else is not found (D80). */
function endedLesson(subjectId: string, lessonId: string) {
  const deps = tutorDeps()
  const l = deps.db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.subjectId !== subjectId || l.endedAt === null) return null
  const s = deps.db
    .select()
    .from(subject)
    .where(eq(subject.id, subjectId))
    .get()!
  return { deps, l, name: s.name }
}

export interface WholePageData {
  subjectName: string | null
  title: string
  number: number
  when: string
  noteSaved: boolean
  entries: EntryEvent[]
  cites: Record<string, Cite>
}

export function getWholePage(
  subjectId: string,
  lessonId: string
): WholePageData | null {
  const found = endedLesson(subjectId, lessonId)
  if (!found) return null
  const { deps, l, name } = found
  return {
    subjectName: name,
    title: lessonName(l),
    number: l.number,
    when: whenLabel(l.endedAt!, deps.now()),
    noteSaved: l.noteSavedAt !== null,
    entries: entriesAfter(deps.db, lessonId, 0),
    cites: readState(deps.db, lessonId)!.cites,
  }
}

export interface NotePageData {
  subjectName: string | null
  title: string
  diagram: EntryEvent | null
  explanation: string | null
  stuck: string | null
  said: EntryEvent[]
  question: string
  cites: Record<string, Cite>
}

/** A saved note (D88); a lesson without one is not found here. */
export function getNotePage(
  subjectId: string,
  lessonId: string
): NotePageData | null {
  const found = endedLesson(subjectId, lessonId)
  if (!found || found.l.noteSavedAt === null || !found.l.note) return null
  const { deps, l, name } = found
  let note: Partial<Note>
  try {
    note = JSON.parse(l.note!) as Partial<Note>
  } catch {
    note = {}
  }
  const entries = entriesAfter(deps.db, lessonId, 0)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const diagram =
    typeof note.diagram === "number" ? byId.get(note.diagram) : undefined
  const said = (Array.isArray(note.said) ? note.said : [])
    .map((id) => byId.get(id))
    .filter((e): e is EntryEvent => e?.who === "learner")
  return {
    subjectName: name,
    title: lessonName(l),
    diagram: diagram?.kind === "diagram" ? diagram : null,
    explanation: note.explanation || null,
    stuck: note.stuck || null,
    said,
    question: note.question || NO_QUESTION,
    cites: readState(deps.db, lessonId)!.cites,
  }
}
