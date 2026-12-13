// The notes' Undo copies (`removeNote`, `reinsertNote`): notes deleted in the
// last minute, so Undo restores the server's own copy and the client sends
// only the id. In memory: the app is one process (D2), and a restart only
// costs an Undo that was about to expire anyway. Kept on globalThis, so the
// notes actions and a course deletion, bundled apart, share one map.

import type { answerNote } from "@/lib/db/schema"

type NoteRow = typeof answerNote.$inferSelect

const g = globalThis as {
  __platoDeletedNotes?: Map<string, { row: NoteRow; deletedAt: number }>
}

export const recentlyDeleted = (g.__platoDeletedNotes ??= new Map())

/** Drops the Undo copies of a deleted course's notes (v1.4 FR-009). */
export function forgetDeletedNotes(courseIds: ReadonlySet<string>): void {
  for (const [id, held] of recentlyDeleted)
    if (courseIds.has(held.row.courseId)) recentlyDeleted.delete(id)
}
