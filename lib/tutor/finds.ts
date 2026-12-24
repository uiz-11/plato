// What one turn's lookups found (v2.4 plan: Facts found in a lesson;
// decisions D24–D26, D30), and the facts of it that are saved.

import { randomUUID } from "node:crypto"

import { and, eq } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, lesson, source } from "@/lib/db/schema"

import { parseMaterial, type Material } from "./material"
import { normalizeQuote } from "./quotes"
import { pageKey } from "./same-page"

/** A fact a lookup found, held until a piece cites it or the turn completes. */
export interface Found {
  id: string
  text: string
  passage: string
  url: string
  title: string
  /** The page's text, for a source row that does not exist yet. */
  pageText: string
  /** `keep_fact` made it: it is saved even if no piece cites it. */
  keep: boolean
}

export interface ReadPage {
  url: string
  title: string
  text: string
}

export interface Finds {
  /** The addresses this turn's searches returned, by same page. */
  searched: Map<string, { url: string; title: string }>
  /** Each page's read, under way or done, so one turn requests it once. */
  reads: Map<string, Promise<ReadPage>>
  /** The pages read, with the step that first read each. */
  read: Map<string, ReadPage & { step: number }>
  facts: Found[]
  /** The fact ids this turn's request holds. */
  included: ReadonlySet<string>
}

export const newFinds = (included: ReadonlySet<string>): Finds => ({
  searched: new Map(),
  reads: new Map(),
  read: new Map(),
  facts: [],
  included,
})

export function materialOf(db: Db, lessonId: string): Material {
  const l = db
    .select({ material: lesson.material })
    .from(lesson)
    .where(eq(lesson.id, lessonId))
    .get()
  return parseMaterial(l?.material ?? null) ?? { facts: [], cautions: [] }
}

const sameQuote = (a: string, b: string) =>
  normalizeQuote(a) === normalizeQuote(b)

export const passagesOf = (json: string | null): string[] =>
  json ? (JSON.parse(json) as string[]) : []

/** The id a passage of a page already has, in the material or this turn. */
export function idOf(
  db: Db,
  lessonId: string,
  finds: Finds,
  url: string,
  passage: string
): string | null {
  const key = pageKey(url)
  for (const f of materialOf(db, lessonId).facts) {
    const row = db.select().from(source).where(eq(source.id, f.source)).get()
    if (!row || pageKey(row.url) !== key) continue
    const quote = passagesOf(row.passages)[f.passage]
    if (quote !== undefined && sameQuote(quote, passage)) return f.id
  }
  return (
    finds.facts.find(
      (f) => pageKey(f.url) === key && sameQuote(f.passage, passage)
    )?.id ?? null
  )
}

/**
 * The next `k` id: above the material, what this turn holds, and any id a
 * saved piece wrote, even one it guessed (D24).
 */
export function nextId(db: Db, lessonId: string, finds: Finds): string {
  const taken = [
    ...materialOf(db, lessonId).facts.map((f) => `[${f.id}]`),
    ...finds.facts.map((f) => `[${f.id}]`),
    ...db
      .select({ body: entry.body })
      .from(entry)
      .where(and(eq(entry.lessonId, lessonId), eq(entry.who, "tutor")))
      .all()
      .map((e) => e.body),
  ]
  let max = 0
  for (const s of taken)
    for (const [, n] of s.matchAll(/\[k(\d+)\]/g))
      max = Math.max(max, Number(n))
  return `k${max + 1}`
}

/** The held facts that any string of a piece cites. */
export function citedBy(finds: Finds, piece: unknown): Found[] {
  const text = JSON.stringify(piece)
  return finds.facts.filter((f) => text.includes(`[${f.id}]`))
}

/**
 * Saves facts at the end of the lesson's material, with their passages and,
 * for a page not yet kept, its source row. Run inside the caller's
 * transaction; a fact already saved is left as it is (D25).
 */
export function saveFacts(
  db: Db,
  lessonId: string,
  facts: Found[],
  at: number
): void {
  if (!facts.length) return
  const { subjectId } = db
    .select({ subjectId: lesson.subjectId })
    .from(lesson)
    .where(eq(lesson.id, lessonId))
    .get()!
  const material = materialOf(db, lessonId)
  const saved = new Set(material.facts.map((f) => f.id))
  const added = facts.filter((f) => !saved.has(f.id))
  if (!added.length) return
  for (const f of added) {
    const row = sourceOfPage(db, subjectId, f.url)
    const passages = passagesOf(row?.passages ?? null)
    let place = passages.findIndex((q) => sameQuote(q, f.passage))
    if (place < 0) place = passages.push(f.passage) - 1
    const id = row?.id ?? randomUUID()
    if (row)
      db.update(source)
        .set({ passages: JSON.stringify(passages) })
        .where(eq(source.id, id))
        .run()
    else
      db.insert(source)
        .values({
          id,
          subjectId,
          url: f.url,
          title: f.title,
          text: f.pageText,
          passages: JSON.stringify(passages),
          fetchedAt: at,
        })
        .run()
    material.facts.push({ id: f.id, text: f.text, source: id, passage: place })
  }
  db.update(lesson)
    .set({ material: JSON.stringify(material) })
    .where(eq(lesson.id, lessonId))
    .run()
}

/** The subject's kept source of the same page as `url`. */
export function sourceOfPage(db: Db, subjectId: string, url: string) {
  const key = pageKey(url)
  if (key === null) return undefined
  return db
    .select()
    .from(source)
    .where(eq(source.subjectId, subjectId))
    .all()
    .find((r) => pageKey(r.url) === key)
}
