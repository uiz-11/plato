import { LIST } from "@/lib/words"
import type { Entry, Kind } from "@/lib/words/kinds"

// The writing rules for the Chinese column (v2.1 FR-005; D14). `checkList`
// returns every line that breaks one, with the key and the rule's name, so a
// test can hand it a bad list for each rule and see that rule named.

export type Violation = { key: string; rule: string; text: string }

const HAN = "\\u4e00-\\u9fff"
const FULL = "，。！？：；、（）“”‘’…"
const LATIN = "A-Za-z0-9"

/** A web address or a file name, whose dots are not punctuation. */
const ADDRESS = /[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g

const RULES: { rule: string; broken: (text: string, kind: Kind) => boolean }[] =
  [
    {
      rule: "space between Chinese and a Latin word or number",
      broken: (t) =>
        new RegExp(`[${HAN}][${LATIN}]|[${LATIN}][${HAN}]`).test(t),
    },
    {
      rule: "no space next to a full-width mark",
      broken: (t) =>
        new RegExp(`[${FULL}] [${LATIN}]|[${LATIN}] [${FULL}]`).test(t),
    },
    {
      rule: "full-width marks only",
      broken: (t) =>
        /[,?!:;()"']|\./.test(
          t
            .replace(ADDRESS, "")
            .replace(/[A-Za-z]+'[A-Za-z]+/g, "")
            // A time of day, as the wireframes write it (v3 D60).
            .replace(/(?<!\d)\d{1,2}:\d\d(?!\d)/g, "")
        ),
    },
    {
      rule: "one ellipsis, written as …",
      broken: (t) => /\.{2,}|…{2,}|…[^…]*…/.test(t),
    },
    { rule: "no 订阅", broken: (t) => t.includes("订阅") },
    { rule: "no 您", broken: (t) => t.includes("您") },
    {
      rule: "full stop exactly on a Sentence",
      broken: (t, kind) => t.includes("。") !== (kind === "Sentence"),
    },
  ]

/** Each Chinese text a line can show: its own, or one for each sample. */
function texts(e: Entry): string[] {
  if ("samples" in e)
    return e.samples.map((a) => (e.zh as (...x: unknown[]) => string)(...a))
  return [e.zh]
}

export function checkList(list: Record<string, Entry> = LIST): Violation[] {
  const out: Violation[] = []
  for (const [key, e] of Object.entries(list))
    for (const text of texts(e))
      for (const r of RULES)
        if (r.broken(text, e.kind)) out.push({ key, rule: r.rule, text })
  return out
}

export { texts, type Entry }
