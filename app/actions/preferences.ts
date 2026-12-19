"use server"

import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { replacePreferences, type SaveResult } from "@/lib/dal/tutor-memory"

const Texts = z.object({
  learner: z.string().optional(),
  notes: z.string().optional(),
})

/**
 * Save on the Preferences tab: the boxes the learner changed, all or none
 * (v2 D54). The page's refresh after it does not replace a box the learner
 * goes on typing in (D55).
 */
export async function savePreferences(input: unknown): Promise<SaveResult> {
  await requireLearner()
  return replacePreferences(Texts.parse(input))
}
