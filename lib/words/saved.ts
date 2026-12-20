import "server-only"

import { cache } from "react"

import { now } from "@/lib/clock"
import { getDb } from "@/lib/db/client"
import { settings } from "@/lib/db/schema"
import { toLanguage, type Language } from "./languages"

/**
 * The saved language, read once per request. It needs no sign-in (the unlock
 * page uses it) and never throws: no database file, no row or a value the code
 * does not know reads as English (v2.1 D8). It is not in `lib/dal/`: it holds
 * no learner data, and the root layout, which any page uses, reads it.
 */
export const getLanguage = cache((): Language => {
  try {
    return toLanguage(getDb().select().from(settings).get()?.language)
  } catch {
    return "en"
  }
})

/** Saves the language. The action checks the value and the hooks first (D11). */
export function writeLanguage(language: Language): void {
  getDb().update(settings).set({ language, updatedAt: now() }).run()
}
