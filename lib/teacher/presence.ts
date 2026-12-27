import { eq } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { lesson } from "@/lib/db/schema"

/** Signals further apart than this count no time between them. */
export const SIGNAL_GAP_MS = 40_000

/**
 * The learner is there (D92): the time since the last signal, from whichever
 * page it came, is added when it is 40 s or less; the time is remembered
 * either way. An ended chat takes none.
 */
export function signal(db: Db, lessonId: string, at: number): void {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  if (!l || l.endedAt !== null) return
  const gap = l.lastHereAt === null ? 0 : at - l.lastHereAt
  db.update(lesson)
    .set({
      lastHereAt: at,
      hereMs: l.hereMs + (gap > 0 && gap <= SIGNAL_GAP_MS ? gap : 0),
    })
    .where(eq(lesson.id, lessonId))
    .run()
}
