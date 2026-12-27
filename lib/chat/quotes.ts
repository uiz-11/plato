// Source text and quotes (plan: What stays of the courses' code): a page's
// readable text, and whether a quote is found in it.

import type { Element, ElementContent, Root as HastRoot } from "hast"
import { fromHtml } from "hast-util-from-html"

export const MIN_PASSAGE_WORDS = 5

// ---------------------------------------------------------------------------
// Source text

const HIDDEN = new Set(["head", "script", "style", "noscript", "template"])
const BLOCK = new Set(
  "address article aside blockquote br caption dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table td th tr ul".split(
    " "
  )
)

/** A page's readable text, with its meta description (D15). */
export function htmlToText(html: string): string {
  const out: string[] = []
  let description = ""
  const meta = (n: HastRoot | ElementContent) => {
    if (n.type !== "element" && n.type !== "root") return
    if (n.type === "element" && n.tagName === "meta") {
      const { name, content } = (n as Element).properties
      if (String(name).toLowerCase() === "description" && content)
        description ||= String(content)
    }
    for (const c of n.children) meta(c as ElementContent)
  }
  const walk = (n: HastRoot | ElementContent, pre = false) => {
    // Code keeps its lines; elsewhere source spacing means nothing.
    if (n.type === "text")
      out.push(pre ? n.value : n.value.replace(/\s+/g, " "))
    if (n.type !== "element" && n.type !== "root") return
    const el = n.type === "element" ? (n as Element) : null
    if (
      el &&
      (HIDDEN.has(el.tagName) ||
        el.properties.hidden ||
        /display\s*:\s*none/i.test(String(el.properties.style ?? "")))
    )
      return
    const block = !!el && BLOCK.has(el.tagName)
    if (block) out.push("\n")
    for (const c of n.children)
      walk(c as ElementContent, pre || el?.tagName === "pre")
    if (block) out.push("\n")
  }
  const root = fromHtml(html)
  meta(root)
  walk(root)
  const body = out
    .join("")
    .replace(/ *\n(?: *\n)*/g, "\n")
    .trim()
  return [description.trim(), body].filter(Boolean).join("\n\n")
}

// ---------------------------------------------------------------------------
// Quote matching

/** Normalizes text for matching: case, spacing, quote marks and dashes. */
export function normalizeQuote(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
    .toLowerCase()
    .replace(/[‘’‚‛ʼ′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
}

const words = new Intl.Segmenter("en", { granularity: "word" })

/** Whether `quote` appears in `text` from word boundary to word boundary. */
function appears(quote: string, text: string): boolean {
  const q = normalizeQuote(quote)
  if (!q) return false
  const t = normalizeQuote(text)
  const segments = words.segment(t)
  const boundary = (i: number) =>
    i === t.length || segments.containing(i)?.index === i
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1))
    if (boundary(i) && boundary(i + q.length)) return true
  return false
}

/** A research note's or claim check's quote, found in the source. */
export const quoteFound = (quote: string, text: string) =>
  normalizeQuote(quote).length >= 12 && appears(quote, text)

/** A passage: long enough to say something, and found in the source. */
export const passageFound = (quote: string, text: string) =>
  [...words.segment(normalizeQuote(quote))].filter((s) => s.isWordLike)
    .length >= MIN_PASSAGE_WORDS && appears(quote, text)
