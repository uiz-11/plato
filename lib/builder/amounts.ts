// Unescaped amounts (T015; decisions D6, D7). The renderer pairs any two
// dollars into math, so "$100 is $5" loses its text. The draft gate refuses
// an amount that is not written as `\$`.

import { visit } from "unist-util-visit"

import { parseMarkdown } from "@/lib/content/render"

/** How to write an amount, for the Write and fix prompts and the gate (D7). */
export const AMOUNT_RULE =
  "Write every amount as \\$ (such as \\$100) in briefs and Markdown fields; in YAML, inside a |- block or without double quotes. Never add the backslash in plain-text fields or code, which would show it. A $…$ formula takes bare numbers or letters, never a dollar sign."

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

/** Where a `$` is never an amount in text, and a figure's plain attributes. */
const NOT_TEXT = new Set([
  "code",
  "inlineCode",
  "math",
  "inlineMath",
  "definition",
  "html",
  "leafDirective",
])

/**
 * Amounts `markdown` leaves unescaped. A formula stays math when it has no
 * space or line break just inside either delimiter and no digit right after
 * the closing one, as in `$2^{128}$`. Code and `$$` blocks are exempt.
 */
export function unescapedAmounts(markdown: string): Amount[] {
  const found: { at: number; text: string }[] = []
  const skip: [number, number][] = []
  visit(parseMarkdown(markdown), (node) => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return

    if (node.type === "inlineMath") {
      const raw = markdown.slice(start, end)
      const open = /^\$*/.exec(raw)![0].length
      const formula =
        !/\s/.test(raw[open]!) &&
        !/\s/.test(raw[raw.length - open - 1]!) &&
        !/\d/.test(markdown[end] ?? "")
      // Either dollar may be the amount's: `$100 is $`, `US$ or $.50`.
      // Quote from the dollar that precedes the number.
      const at = NUMBER.test(raw.slice(open))
        ? start
        : NUMBER.test(markdown.slice(end))
          ? end - 1
          : null
      if (!formula && at !== null) found.push({ at, text: markdown.slice(at) })
    }
    if (NOT_TEXT.has(node.type)) skip.push([start, end])
    // A link's destination.
    if (node.type === "link") {
      const label = node.children.at(-1)?.position?.end.offset
      if (label !== undefined) skip.push([label, end])
    }
  })
  // The source itself, not the text nodes: GFM splits text around a bare URL
  // into nodes with no position.
  for (const m of markdown.matchAll(BEFORE_NUMBER)) {
    const at = m.index + m[1]!.length
    // An even run of backslashes escapes itself, not the dollar.
    if (m[1]!.length % 2 === 0 && !skip.some(([a, b]) => at >= a && at < b))
      found.push({ at, text: markdown.slice(at) })
  }
  return found
    .sort((a, b) => a.at - b.at)
    .map(({ at, text }) => ({
      line: markdown.slice(0, at).split("\n").length,
      text: text.replace(/\s+/g, " ").slice(0, QUOTE),
    }))
}
