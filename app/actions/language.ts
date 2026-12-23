"use server"

import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { writeLanguage } from "@/lib/words/saved"
import { underLanguageHooks } from "@/lib/language-hooks"
import { testHooksEnabled } from "@/lib/test-hooks"
import { LANGUAGES } from "@/lib/words/languages"

export type LanguageResult = { ok: true } | { ok: false }

/**
 * Saves the language chosen in Preferences for the signed-in learner (v2.1
 * D12, D48). Test hooks only make the save fail (D13).
 */
export async function saveLanguage(input: unknown): Promise<LanguageResult> {
  await requireLearner()
  const language = z.enum(LANGUAGES).parse(input)
  if (testHooksEnabled() && (await underLanguageHooks(language)))
    return { ok: false }
  writeLanguage(language)
  return { ok: true }
}
