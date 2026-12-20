import type { Entry, Fn } from "./kinds"
import { LIST } from "./list"

export { LANGUAGES, toLanguage, type Language } from "./languages"
import type { Language } from "./languages"

export type Key = keyof typeof LIST

export type Words = {
  [K in Key]: (typeof LIST)[K] extends Fn<infer A>
    ? (...a: A) => string
    : string
}

const cache = new Map<Language, Words>()

/** The list in one language: a string for a fixed line, a function for the rest. */
export function words(lang: Language): Words {
  let w = cache.get(lang)
  if (!w) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(LIST) as [string, Entry][])
      out[k] = v[lang]
    w = out as Words
    cache.set(lang, w)
  }
  return w
}

export { LIST }
