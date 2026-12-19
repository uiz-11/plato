import "server-only"

import { eq } from "drizzle-orm"

import { requireLearner } from "@/lib/auth/learner"
import { now as clock } from "@/lib/clock"
import { getDb } from "@/lib/db/client"
import { tutorMemory } from "@/lib/db/schema"
import { tutorLinesAfterSave } from "@/lib/tutor/memory"
import { MEMORY_LIMIT, countText, storedText } from "@/lib/tutor/text-count"

export interface Preferences {
  /** What the tutor knows about the learner. */
  learner: string
  /** How the tutor teaches the learner. */
  notes: string
}

/** The two texts, for the Preferences tab (D55: read once, in the layout). */
export async function getPreferences(): Promise<Preferences> {
  await requireLearner()
  return readPreferences()
}

export function readPreferences(db = getDb()): Preferences {
  const rows = db.select().from(tutorMemory).all()
  const text = (kind: "learner" | "notes") =>
    rows.find((r) => r.kind === kind)?.text ?? ""
  return { learner: text("learner"), notes: text("notes") }
}

export type SaveResult =
  | { ok: true; learner?: string; notes?: string }
  | { ok: false; tooLong: { learner?: number; notes?: number } }

/**
 * Replaces the texts given, all or none (D54): the learner's words win over
 * the tutor's update. A text not given is left as it is, with its tutor lines,
 * so a box the learner did not change keeps what the tutor wrote meanwhile. A
 * text over the limit refuses the whole save.
 */
export function replacePreferences(
  input: Partial<Preferences>,
  db = getDb(),
  now: number = clock()
): SaveResult {
  const over = (text: string) => Math.max(0, countText(text) - MEMORY_LIMIT)
  const kinds = (["learner", "notes"] as const).filter(
    (k) => input[k] !== undefined
  )
  const tooLong: { learner?: number; notes?: number } = {}
  for (const k of kinds) if (over(input[k]!)) tooLong[k] = over(input[k]!)
  if (tooLong.learner || tooLong.notes) return { ok: false, tooLong }
  const stored: Partial<Preferences> = {}
  for (const k of kinds) stored[k] = storedText(input[k]!)
  db.transaction((tx) => {
    for (const kind of kinds) {
      const row = tx
        .select()
        .from(tutorMemory)
        .where(eq(tutorMemory.kind, kind))
        .get()
      const lines = tutorLinesAfterSave(
        stored[kind]!,
        row ? (JSON.parse(row.tutorLines) as string[]) : []
      )
      tx.insert(tutorMemory)
        .values({
          kind,
          text: stored[kind]!,
          tutorLines: JSON.stringify(lines),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: tutorMemory.kind,
          set: {
            text: stored[kind]!,
            tutorLines: JSON.stringify(lines),
            updatedAt: now,
          },
        })
        .run()
    }
  })
  return { ok: true, ...stored }
}
