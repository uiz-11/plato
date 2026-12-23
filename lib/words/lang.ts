// Which language a block of text is in, for its `lang` (v2.1 T003, D43).

import type { Language } from "./languages"

/** One Han character marks a block as Chinese; "…" or “” alone do not. */
const HAN = /\p{Script=Han}/u

/** The `lang` of a block: `zh-Hans` when it holds a Han character, else `en`. */
export function langOf(text: string): "zh-Hans" | "en" {
  return HAN.test(text) ? "zh-Hans" : "en"
}

/** The `lang` of Plato's own words in a Plato language. */
export const htmlLang = (l: Language): "zh-Hans" | "en" =>
  l === "zh" ? "zh-Hans" : "en"
