// The material of a lesson and what is checked on the way to it (v2 plan:
// Preparing; decisions D117 to D122, D125): the facts and cautions as saved,
// the check of what the two model steps return, and the source numbers.

import { eq, inArray } from "drizzle-orm"
import { z } from "zod"

import { normalizeQuote, quoteFound } from "@/lib/tutor/quotes"
import type { Db } from "@/lib/db/client"
import { lesson, point, source } from "@/lib/db/schema"

import type { Cite } from "./page-state"

export const PREPARE_POINTS = 3
export const PAGE_CHARS = 24_000
export const MAX_PAGES = 4
export const MAX_FACTS_POINT = 6
export const MAX_CAUTIONS = 6
export const CAUTION_CHARS = 300

export interface Fact {
  id: string
  /** None for a fact found in a lesson (v2.4 D23). */
  point?: string
  text: string
  source: string
  /** The place of its quote in the source's passages. */
  passage: number
}
export interface Material {
  facts: Fact[]
  cautions: string[]
}

export function parseMaterial(json: string | null): Material | null {
  if (!json) return null
  try {
    const m = JSON.parse(json) as Material
    return Array.isArray(m.facts) && Array.isArray(m.cautions) ? m : null
  } catch {
    return null
  }
}

/** The material as the tutor reads it: a line a fact, then the cautions (D124). */
export function materialLines(db: Db, m: Material): string[] {
  const text = new Map(
    db
      .select({ id: point.id, text: point.text })
      .from(point)
      .where(
        inArray(
          point.id,
          m.facts.flatMap((f) => f.point ?? [])
        )
      )
      .all()
      .map((p) => [p.id, p.text])
  )
  return [
    ...m.facts.map((f) =>
      f.point === undefined
        ? `${f.id}: ${f.text}`
        : `${f.id} (${text.get(f.point) ?? "?"}): ${f.text}`
    ),
    ...m.cautions.map((c) => `Caution: ${c}`),
  ]
}

// ---------------------------------------------------------------------------
// What the two steps return

const Step1 = z.object({
  facts: z.array(
    z.object({ point: z.string(), text: z.string(), passage: z.string() })
  ),
})
const Pages = z.object({
  pages: z.array(z.object({ url: z.string(), title: z.string() })),
})
const Step3 = z.object({
  facts: z.array(
    z.object({
      point: z.string(),
      text: z.string(),
      page: z.string(),
      quote: z.string(),
    })
  ),
  cautions: z.array(z.string()),
})
export { Step1, Step3, Pages }

export interface Kept {
  point: string
  text: string
  source: string
  quote: string
}

/** The facts of step 1: each names a passage that was given, for a point that was asked. */
export function checkStep1(
  raw: z.infer<typeof Step1>,
  points: string[],
  passages: Map<string, { source: string; quote: string }>
): Kept[] {
  const kept: Kept[] = []
  for (const f of raw.facts) {
    const p = passages.get(f.passage.trim())
    if (!p || !points.includes(f.point) || !f.text.trim()) continue
    kept.push({
      point: f.point,
      text: f.text.trim(),
      source: p.source,
      quote: p.quote,
    })
  }
  return limit(kept)
}

/** The facts of step 3: the quote is in its page (D121). */
export function checkStep3(
  raw: z.infer<typeof Step3>,
  points: string[],
  pages: Map<string, { source: string; text: string }>
): { facts: Kept[]; cautions: string[] } {
  const kept: Kept[] = []
  for (const f of raw.facts) {
    const page = pages.get(f.page.trim())
    if (!page || !points.includes(f.point) || !f.text.trim()) continue
    if (!quoteFound(f.quote, page.text)) continue
    kept.push({
      point: f.point,
      text: f.text.trim(),
      source: page.source,
      quote: f.quote.trim(),
    })
  }
  const cautions = raw.cautions
    .map((c) => [...c.trim()].slice(0, CAUTION_CHARS).join(""))
    .filter(Boolean)
    .slice(0, MAX_CAUTIONS)
  return { facts: limit(kept), cautions }
}

/** At most 6 facts a point, in the order given. */
function limit(facts: Kept[]): Kept[] {
  const per = new Map<string, number>()
  const out: Kept[] = []
  for (const f of facts) {
    const n = per.get(f.point) ?? 0
    if (n >= MAX_FACTS_POINT) continue
    per.set(f.point, n + 1)
    out.push(f)
  }
  return out
}

/** The same quote with spaces and case made alike. */
const same = (a: string, b: string) =>
  normalizeQuote(a).toLowerCase() === normalizeQuote(b).toLowerCase()

/**
 * The material of the facts kept, and the passages they add to their sources
 * (D117). Ids are f1, f2, ... in this lesson.
 */
export function buildMaterial(
  db: Db,
  kept: Kept[],
  cautions: string[]
): { material: Material; passages: Map<string, string[]> } {
  const passages = new Map<string, string[]>()
  const facts: Fact[] = []
  for (const k of kept) {
    let list = passages.get(k.source)
    if (!list) {
      const row = db
        .select({ passages: source.passages })
        .from(source)
        .where(eq(source.id, k.source))
        .get()
      list = row?.passages ? (JSON.parse(row.passages) as string[]) : []
      passages.set(k.source, list)
    }
    let at = list.findIndex((q) => same(q, k.quote))
    if (at < 0) at = list.push(k.quote) - 1
    facts.push({
      id: `f${facts.length + 1}`,
      point: k.point,
      text: k.text,
      source: k.source,
      passage: at,
    })
  }
  return { material: { facts, cautions }, passages }
}

// ---------------------------------------------------------------------------
// Source numbers (D125)

/** For every fact id of a lesson's material, the source it opens. */
export function citesOf(db: Db, lessonId: string): Record<string, Cite> {
  const l = db
    .select({ material: lesson.material })
    .from(lesson)
    .where(eq(lesson.id, lessonId))
    .get()
  const m = parseMaterial(l?.material ?? null)
  if (!m || !m.facts.length) return {}
  const rows = new Map(
    db
      .select()
      .from(source)
      .where(
        inArray(
          source.id,
          m.facts.map((f) => f.source)
        )
      )
      .all()
      .map((r) => [r.id, r])
  )
  const numbers = new Map<string, number>()
  const out: Record<string, Cite> = {}
  for (const f of m.facts) {
    const row = rows.get(f.source)
    if (!row) continue
    if (!numbers.has(f.source)) numbers.set(f.source, numbers.size + 1)
    const passages = row.passages ? (JSON.parse(row.passages) as string[]) : []
    let site = row.url
    try {
      site = new URL(row.url).hostname.replace(/^www\./, "")
    } catch {
      // Keep the address as the name.
    }
    out[f.id] = {
      n: numbers.get(f.source)!,
      title: row.title,
      site,
      url: row.url,
      passage: passages[f.passage] ?? "",
    }
  }
  return out
}
