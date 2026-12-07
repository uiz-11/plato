// Unescaped amounts (T015; decisions D6, D7). The renderer pairs any two
// dollars into math, so "$100 is $5" loses its text. The draft gate refuses
// an amount that is not written as `\$`.

import { SKIP, visit } from "unist-util-visit"

import { parseMarkdown } from "@/lib/content/render"

/** How to write an amount, for the Write and fix prompts and the gate (D7). */
export const AMOUNT_RULE =
  "Write every amount as \\$ (such as \\$100) in briefs and Markdown fields; in YAML, inside a |- block or without double quotes. Never add the backslash in plain-text fields or code, which would show it."

/** A `$` right before a number: `$5`, `$.50`, `$-5`. */
const BEFORE_NUMBER = /(\\*)\$(?=[-.]?\d)/g
const NUMBER = /^[-.]?\d/
/** The most of a passage quoted back. */
const QUOTE = 24

export interface Amount {
  /** The line in `markdown`, from 1. */
  line: number
  text: string
}

/**
 * Amounts `markdown` leaves unescaped. A formula stays math when it has no
 * space or line break just inside either delimiter and no digit right after
 * the closing one, as in `$2^{128}$`. Code and `$$` blocks are exempt.
 */
export function unescapedAmounts(markdown: string): Amount[] {
  const found: Amount[] = []
  visit(parseMarkdown(markdown), (node) => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return
    const raw = markdown.slice(start, end)
    const add = (at: number, text: string) =>
      found.push({
        line: markdown.slice(0, at).split("\n").length,
        text: text.replace(/\s+/g, " ").slice(0, QUOTE),
      })

    if (node.type === "inlineMath") {
      const open = /^\$*/.exec(raw)![0].length
      const digitAfter = /\d/.test(markdown[end] ?? "")
      const formula =
        !/\s/.test(raw[open]!) &&
        !/\s/.test(raw[raw.length - open - 1]!) &&
        !digitAfter
      if (!formula && (digitAfter || NUMBER.test(raw.slice(open))))
        add(start, raw)
      return SKIP
    }
    if (node.type === "text")
      for (const m of raw.matchAll(BEFORE_NUMBER))
        // An even run of backslashes escapes itself, not the dollar.
        if (m[1]!.length % 2 === 0) {
          const at = m.index + m[1]!.length
          add(start + at, raw.slice(at))
        }
  })
  return found
}
