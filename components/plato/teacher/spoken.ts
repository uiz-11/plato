// Where spoken text goes in the box (v3.1 FR-002).

import { MAX_SAY } from "@/lib/teacher/limits"

/** Chinese characters, and the punctuation written with them. */
const CHINESE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u
/** Written with both languages: the character on their other side tells. */
const EITHER = "[‘’“”…—]*"
const LEADING = new RegExp(`^${EITHER}`)
const TRAILING = new RegExp(`${EITHER}$`)

const isChinese = (c: string | undefined) => c !== undefined && CHINESE.test(c)

/** The box's text with `spoken` at its end, and one space between when it needs one. */
export function withSpoken(text: string, spoken: string): string {
  const space =
    text !== "" &&
    !/\s$/.test(text) &&
    !isChinese([...text.replace(TRAILING, "")].at(-1)) &&
    !isChinese([...spoken.replace(LEADING, "")][0])
  return (text + (space ? " " : "") + spoken).slice(0, MAX_SAY)
}
