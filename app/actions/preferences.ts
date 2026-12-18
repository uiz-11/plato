"use server"

import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { replacePreferences, type SaveResult } from "@/lib/dal/tutor-memory"

const Texts = z.object({ learner: z.string(), notes: z.string() })

/**
 * Save on the Preferences tab: both boxes at once, or neither (v2 D54). The
 * page does not refresh from this, so a box the learner goes on typing in is
 * not replaced (D55).
 */
export async function savePreferences(input: unknown): Promise<SaveResult> {
  await requireLearner()
  return replacePreferences(Texts.parse(input))
}
