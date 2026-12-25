import "server-only"

// What the lesson's page starts from (v2 decision D15): the lesson's title,
// its entries so far and its state. The page then follows the stream from the
// last entry it was given.

import { getDb } from "@/lib/db/client"
import {
  entriesAfter,
  oldLesson,
  readState,
  type EntryEvent,
  type LessonState,
} from "@/lib/teacher/lessons"

export interface LessonPageData {
  entries: EntryEvent[]
  state: LessonState
}

export function getLessonPage(id: string): LessonPageData | null {
  const db = getDb()
  const l = oldLesson(db, id)
  if (!l) return null
  return {
    entries: entriesAfter(db, id, 0),
    state: readState(db, id)!,
  }
}
