// The passage record (tasks T016, spec FR-017; v1.1 decisions D14–D17). Write
// and fixes list a verbatim quote for each cited block and source; code keeps
// the entries it can find in the source's saved text, and labels the blocks
// left without one.

import { createHash } from "node:crypto"

import { fromHtml } from "hast-util-from-html"
import type { Element, ElementContent, Root as HastRoot } from "hast"
import type { Nodes as MdastNodes } from "mdast"
import { parse, parseDocument, isScalar, visit as visitYaml } from "yaml"

import { stripCodeLabel, UNCONFIRMED_TEXT } from "@/lib/content/derive"
import { parseMarkdown } from "@/lib/content/render"

import type { Workspace } from "./workspace"

export { UNCONFIRMED_TEXT }
/** The label code adds to a block whose source does not confirm it. */
export const UNCONFIRMED = ` :uncertain[${UNCONFIRMED_TEXT}]`

export const PASSAGES_DIR = "passages"
export const PASSAGES_PATH = "evidence/passages.json"
/** Passages found in a draft that then went to a fix. */
export const HELD_PATH = "evidence/passages-held.json"
export const passagesFile = (lessonId: string) =>
  `${PASSAGES_DIR}/${lessonId}.yaml`

export const MIN_PASSAGE_WORDS = 5
const MIN_AT_CHARS = 24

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

// ---------------------------------------------------------------------------
// Cited blocks

export interface Block {
  /** The block's Markdown as written. */
  text: string
  /** The sources its citations name. */
  sources: string[]
  /** It has an `:uncertain` label other than code's. */
  ownUncertain: boolean
}

interface Placed extends Block {
  /** Where a label goes in the brief. */
  end: number
}

function inspect(tree: MdastNodes) {
  const sources = new Set<string>()
  let ownUncertain = false
  const walk = (n: MdastNodes) => {
    if (n.type === "textDirective") {
      const label = n.children
        .map((c) => ("value" in c ? c.value : ""))
        .join("")
      if (n.name === "cite")
        for (const id of label.split(",")) if (id.trim()) sources.add(id.trim())
      if (n.name === "uncertain" && label !== UNCONFIRMED_TEXT)
        ownUncertain = true
    }
    if ("children" in n) for (const c of n.children) walk(c as MdastNodes)
  }
  walk(tree)
  return { sources: [...sources], ownUncertain }
}

/** The brief's cited paragraphs, list items and table cells. */
function briefBlocks(md: string): Placed[] {
  const out: Placed[] = []
  const walk = (n: MdastNodes) => {
    if (n.type === "paragraph" || n.type === "tableCell") {
      const found = inspect(n)
      const first = n.children[0]?.position?.start.offset
      const end = n.children.at(-1)?.position?.end.offset
      if (found.sources.length && first !== undefined && end !== undefined)
        out.push({ ...found, text: md.slice(first, end), end })
      return
    }
    if ("children" in n) for (const c of n.children) walk(c as MdastNodes)
  }
  walk(parseMarkdown(md))
  return out
}

/** The lesson YAML's cited Markdown fields. */
function yamlBlocks(yaml: string): Block[] {
  const out: Block[] = []
  visitYaml(parseDocument(yaml), {
    Scalar(_key, node) {
      if (!isScalar(node) || typeof node.value !== "string") return
      const found = inspect(parseMarkdown(node.value))
      if (found.sources.length) out.push({ ...found, text: node.value })
    },
  })
  return out
}

export const citedBlocks = (brief: string, yaml: string): Block[] => [
  ...briefBlocks(brief),
  ...yamlBlocks(yaml),
]

/** A block's text without citations and code's label. */
export const bareText = (text: string) =>
  stripCodeLabel(text)
    .replace(/:cite\[[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim()

export const blockHash = (text: string) =>
  createHash("sha256").update(bareText(text)).digest("hex")

const opening = (text: string) =>
  normalizeQuote(
    bareText(text.replace(/^\s*([-+*]|\d+[.)])\s+/, "")).replace(/[*_`]/g, "")
  )

// ---------------------------------------------------------------------------
// The record

export interface Passage {
  at: string
  source: string
  quote: string
}

/** Lesson id → `<block hash> <source>` → the passage found for it. */
export type PassageRecord = Record<string, Record<string, Passage>>

export const readPassages = (ws: Workspace): PassageRecord =>
  ws.files().has(PASSAGES_PATH)
    ? (JSON.parse(ws.read(PASSAGES_PATH)) as PassageRecord)
    : {}

/** The entries of a lesson's list; a malformed list or entry gives none. */
function entries(ws: Workspace, lessonId: string): Passage[] {
  const path = passagesFile(lessonId)
  if (!ws.files().has(path)) return []
  let list: unknown
  try {
    list = parse(ws.read(path))
  } catch {
    return []
  }
  return Array.isArray(list)
    ? list.filter((e): e is Passage =>
        [e?.at, e?.source, e?.quote].every((v) => typeof v === "string")
      )
    : []
}

/** The one block of `blocks` that `at` opens, or none (D14). */
function blockAt(blocks: Block[], at: string): Block | null {
  const start = opening(at)
  const hits = blocks.filter((b) => {
    const text = opening(b.text)
    return (
      start === text || (at.length >= MIN_AT_CHARS && text.startsWith(start))
    )
  })
  return start && hits.length === 1 ? hits[0] : null
}

/** Code's label on each brief block that `needs` it, and on no other. */
function labelBrief(md: string, needs: (b: Block) => boolean): string {
  let out = stripCodeLabel(md)
  for (const b of briefBlocks(out).reverse())
    if (needs(b)) out = out.slice(0, b.end) + UNCONFIRMED + out.slice(b.end)
  return out
}

function labelYaml(yaml: string, needs: (b: Block) => boolean): string {
  const doc = parseDocument(yaml)
  let changed = false
  visitYaml(doc, {
    Scalar(_key, node) {
      if (!isScalar(node) || typeof node.value !== "string") return
      const bare = stripCodeLabel(node.value)
      const found = inspect(parseMarkdown(bare))
      const next =
        found.sources.length && needs({ ...found, text: bare })
          ? `${bare.trimEnd()}${UNCONFIRMED}`
          : bare
      if (next !== node.value) {
        node.value = next
        changed = true
      }
    },
  })
  // No folding: the claim check reads citing text line by line.
  return changed ? doc.toString({ lineWidth: 0 }) : yaml
}

const lessonsDir = (courseId: string) => `courses/${courseId}/lessons/`

/** Each lesson's two files, as far as the draft has them. */
function lessonTexts(ws: Workspace, courseId: string, only?: string) {
  const base = lessonsDir(courseId)
  const read = (p: string) => (ws.files().has(p) ? ws.read(p) : "")
  return ws
    .list()
    .filter((p) => p.startsWith(base) && p.endsWith(".md"))
    .map((p) => p.slice(base.length, -".md".length))
    .filter((id) => only === undefined || id === only)
    .map((id) => ({
      id,
      brief: read(`${base}${id}.md`),
      yaml: read(`${base}${id}.yaml`),
    }))
}

const readHeld = (ws: Workspace): PassageRecord =>
  ws.files().has(HELD_PATH)
    ? (JSON.parse(ws.read(HELD_PATH)) as PassageRecord)
    : {}

/** Adds the listed entries that pass (D15) to `record`, and returns them. */
function takeIn(
  ws: Workspace,
  record: PassageRecord,
  files: ReturnType<typeof lessonTexts>,
  sourceText: (sourceId: string) => string
): Map<string, Passage[]> {
  const taken = new Map<string, Passage[]>()
  for (const { id, brief, yaml } of files) {
    let blocks: Block[]
    try {
      blocks = citedBlocks(brief, yaml)
    } catch {
      continue // a broken draft has no blocks to match yet
    }
    for (const e of entries(ws, id)) {
      const block = blockAt(blocks, e.at)
      if (
        !block?.sources.includes(e.source) ||
        !passageFound(e.quote, sourceText(e.source))
      )
        continue
      record[id] ??= {}
      record[id][`${blockHash(block.text)} ${e.source}`] = e
      taken.set(id, [...(taken.get(id) ?? []), e])
    }
  }
  return taken
}

const count = (taken: Map<string, Passage[]>) =>
  [...taken.values()].flat().length

/**
 * Before a fix, which may rewrite the lists: keeps what they already show for
 * the draft's blocks, and takes those entries off them, so none is matched
 * again to a block the fix rewrites (D14). As `recordPassages`, only the
 * Write stage (`start`) holds anything in a build without a record (D17).
 */
export function holdPassages(
  ws: Workspace,
  courseId: string,
  sourceText: (sourceId: string) => string,
  { start = false, only }: { start?: boolean; only?: string } = {}
): number {
  if (!start && !ws.files().has(PASSAGES_PATH)) return 0
  const held = readHeld(ws)
  const taken = takeIn(ws, held, lessonTexts(ws, courseId, only), sourceText)
  if (!taken.size) return 0
  // Held first: a repeat of this step must not lose them.
  ws.write(HELD_PATH, JSON.stringify(held, null, 1))
  for (const [id, done] of taken) {
    const left = entries(ws, id).filter(
      (e) => !done.some((d) => JSON.stringify(d) === JSON.stringify(e))
    )
    ws.write(passagesFile(id), JSON.stringify(left))
  }
  return count(taken)
}

/** The stored passages, with those held for the next gate. */
function known(ws: Workspace): PassageRecord {
  const out = readPassages(ws)
  for (const [id, found] of Object.entries(readHeld(ws)))
    out[id] = { ...out[id], ...found }
  return out
}

/**
 * Takes in each lesson's listed passages, then labels the cited blocks still
 * missing one (D14, D16). Only `start`, the Write stage, creates the record:
 * a build without it is left as written (D17).
 */
export function recordPassages(
  ws: Workspace,
  courseId: string,
  sourceText: (sourceId: string) => string,
  /** `only`: the one lesson a lesson build may change (v1.2 D34). */
  { start = false, only }: { start?: boolean; only?: string } = {}
): { recorded: number; labelled: number } {
  const result = { recorded: 0, labelled: 0 }
  if (!start && !ws.files().has(PASSAGES_PATH)) return result
  const record = known(ws)
  const files = lessonTexts(ws, courseId, only)
  result.recorded = count(takeIn(ws, record, files, sourceText))
  // The record first: a repeat of this step must not lose what it took in.
  ws.write(PASSAGES_PATH, JSON.stringify(record, null, 1))
  if (ws.files().has(HELD_PATH)) ws.write(HELD_PATH, "{}")
  const base = lessonsDir(courseId)
  for (const { id, brief, yaml } of files) {
    if (ws.files().has(passagesFile(id))) ws.write(passagesFile(id), "[]\n")
    const needs = (b: Block) => {
      const missing =
        !b.ownUncertain &&
        b.sources.some((s) => !record[id]?.[`${blockHash(b.text)} ${s}`])
      if (missing) result.labelled++
      return missing
    }
    const md = labelBrief(brief, needs)
    if (md !== brief) ws.write(`${base}${id}.md`, md)
    const labelled = labelYaml(yaml, needs)
    if (labelled !== yaml) ws.write(`${base}${id}.yaml`, labelled)
  }
  return result
}

/** The passages found for a lesson's current blocks, for a fix (D18). */
export function lessonPassages(
  ws: Workspace,
  courseId: string,
  lessonId: string
): Passage[] {
  const lesson = lessonTexts(ws, courseId).find((l) => l.id === lessonId)
  if (!lesson) return []
  const stored = known(ws)[lessonId] ?? {}
  try {
    return citedBlocks(lesson.brief, lesson.yaml).flatMap((b) =>
      b.sources.flatMap((s) => stored[`${blockHash(b.text)} ${s}`] ?? [])
    )
  } catch {
    return []
  }
}
