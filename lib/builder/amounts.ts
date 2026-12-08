// Unescaped amounts (T015; decisions D6, D7). The renderer pairs any two
// dollars into math, so "$100 is $5" loses its text. The draft gate refuses
// an amount that is not written as `\$`.

import { visit } from "unist-util-visit"

import { parseMarkdown } from "@/lib/content/render"

/** How to write an amount, for the Write and fix prompts and the gate (D7). */
export const AMOUNT_RULE =
  "Write every amount as \\$ (such as \\$100) in briefs and Markdown fields; in YAML, inside a |- block or without double quotes. In plain-text fields write it with a bare dollar (such as $100), with no backslash and no formula; never add the backslash in code, which would show it. A $…$ formula takes bare numbers or letters, never a dollar sign."

/** A `$` before a number: `$5`, `$.50`, `$-5`, `US$ 100`. */
const BEFORE_NUMBER = /(\\*)\$(?=[ \t ]*[-.]?\d)/g
/** The most of a passage quoted back. */
const QUOTE = 24
const NUMBER = /^[-.]?\d/

export interface Amount {
  /** The line in `markdown`, from 1. */
  line: number
  text: string
}

/** Where a `$` is never an amount in text, and a figure's plain attributes. */
const NOT_TEXT = new Set([
  "code",
  "inlineCode",
  "definition",
  "html",
  "leafDirective",
])

/**
 * Whether the `$…$` at `start` is a formula rather than two paired amounts:
 * no space or line break just inside either delimiter, and no digit right
 * after the closing one. A span that opens on a number also may not be
 * followed by `.5` or `-5`, as in `$.05/$.10`, while `$n$-1` stays math.
 */
function isFormula(markdown: string, start: number, end: number): boolean {
  const raw = markdown.slice(start, end)
  const open = /^\$*/.exec(raw)![0].length
  const next = NUMBER.test(raw.slice(open)) ? NUMBER : /^\d/
  return (
    !/\s/.test(raw[open]!) &&
    !/\s/.test(raw[raw.length - open - 1]!) &&
    !next.test(markdown.slice(end))
  )
}

/**
 * Amounts `markdown` leaves unescaped: each `$` before a number outside a
 * formula, code and `$$` blocks.
 */
export function unescapedAmounts(markdown: string): Amount[] {
  const skip: [number, number][] = []
  visit(parseMarkdown(markdown), (node) => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return

    if (
      NOT_TEXT.has(node.type) ||
      // Text after the opening `$$` makes it a line that starts with an
      // amount, not a block.
      (node.type === "math" && !node.meta) ||
      (node.type === "inlineMath" && isFormula(markdown, start, end))
    )
      skip.push([start, end])
    // A link's destination.
    if (node.type === "link") {
      const label = node.children.at(-1)?.position?.end.offset
      if (label !== undefined) skip.push([label, end])
    }
  })
  // The source itself, not the text nodes: GFM splits text around a bare URL
  // into nodes with no position.
  return [...markdown.matchAll(BEFORE_NUMBER)].flatMap((m) => {
    const at = m.index + m[1]!.length
    // An even run of backslashes escapes itself, not the dollar.
    if (m[1]!.length % 2 || skip.some(([a, b]) => at >= a && at < b)) return []
    return {
      line: markdown.slice(0, at).split("\n").length,
      text: markdown.slice(at).replace(/\s+/g, " ").slice(0, QUOTE),
    }
  })
}
