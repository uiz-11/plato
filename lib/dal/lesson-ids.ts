import "server-only"

// The lesson ids the layouts render for the clean-up of drafts (v2.3 D48):
// ids only, and only for an unlocked learner.

import { isLearner } from "@/lib/auth/learner"
import { getDb } from "@/lib/db/client"
import { lessonIds } from "@/lib/teacher/lessons"

/** Every lesson's id, or null for a learner who has not unlocked Plato. */
export async function lessonIdsIfUnlocked(): Promise<string[] | null> {
  if (!(await isLearner())) return null
  return lessonIds(getDb())
}
