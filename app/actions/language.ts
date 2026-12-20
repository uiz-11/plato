"use server"

import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { writeLanguage } from "@/lib/words/saved"
import { underLanguageHooks } from "@/lib/language-hooks"
import { testHooksEnabled } from "@/lib/test-hooks"
import { LANGUAGES } from "@/lib/words/languages"

export type LanguageResult = { ok: true } | { ok: false }

/**
 * Saves the language chosen in Preferences (v2.1 D11, D12). Until T003 opens
 * the setting, only a server with test hooks on can change it: with them off
 * this refuses, whoever calls it.
 */
export async function saveLanguage(input: unknown): Promise<LanguageResult> {
  if (!testHooksEnabled()) throw new Error("Not available")
  await requireLearner()
  const language = z.enum(LANGUAGES).parse(input)
  if (await underLanguageHooks(language)) return { ok: false }
  writeLanguage(language)
  return { ok: true }
}
