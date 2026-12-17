import "server-only"

// What the lesson's page starts from (v2 decision D15): the lesson's title,
// its entries so far and its state. The page then follows the stream from the
// last entry it was given.

import { eq } from "drizzle-orm"

import { getDb } from "@/lib/db/client"
import { subject } from "@/lib/db/schema"
import {
  entriesAfter,
  getLesson,
  readState,
  type EntryEvent,
  type LessonState,
} from "@/lib/tutor/lessons"
import { words } from "@/components/plato/tutor/words"

export interface LessonPageData {
  title: string
  entries: EntryEvent[]
  state: LessonState
}

/** "New subject" until the tutor has named it, then its name, and "· Lesson 1" once the lesson starts. */
export function lessonTitle(
  name: string | null,
  number: number,
  started: boolean
): string {
  if (name === null) return words.newSubject
  return started ? `${name} · ${words.lesson} ${number}` : name
}

export function getLessonPage(id: string): LessonPageData | null {
  const db = getDb()
  const l = getLesson(db, id)
  if (!l) return null
  const name =
    db
      .select({ name: subject.name })
      .from(subject)
      .where(eq(subject.id, l.subjectId))
      .get()?.name ?? null
  return {
    title: lessonTitle(name, l.number, l.startedAt !== null),
    entries: entriesAfter(db, id, 0),
    state: readState(db, id)!,
  }
}
