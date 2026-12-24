// Preparing a lesson (v2 plan: Preparing; decisions D113 to D123): the facts of
// its next points from the passages the subject keeps, and when they are not
// enough, from pages that a search finds. One run is one call of `prepareBody`;
// the job around it (runs, failures, sleep) is in after.ts.

import { randomUUID } from "node:crypto"

import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm"
import type { z } from "zod"

import { jsonFormat, parse } from "@/lib/tutor/json"
import { htmlToText } from "@/lib/tutor/quotes"
import { fetchPublic } from "@/lib/tutor/web"
import { ConnectionUnavailable } from "@/lib/chatgpt/connection"
import { ProviderError } from "@/lib/chatgpt/errors"
import { cleanSourceUrl, type Tool } from "@/lib/chatgpt/responses"
import type { Db } from "@/lib/db/client"
import { lesson, point, source, subject } from "@/lib/db/schema"

import type { CallDeps } from "./call"
import { wakeLesson } from "./events"
import { materialOf, sourceOfPage } from "./finds"
import { readInstructions } from "./instructions"
import { pageKey } from "./same-page"
import {
  MAX_PAGES,
  PAGE_CHARS,
  PREPARE_POINTS,
  Pages,
  Step1,
  Step3,
  buildMaterial,
  checkStep1,
  checkStep3,
  type Kept,
} from "./material"

/** The tokens one preparation may use before its next call is refused (D123). */
export const PREPARE_TOKEN_CAP = 50_000

/** The first points not taught, in the outline's order (D114). */
export function pointsToPrepare(db: Db, subjectId: string) {
  return db
    .select({ id: point.id, text: point.text })
    .from(point)
    .where(and(eq(point.subjectId, subjectId), isNull(point.taughtDay)))
    .orderBy(asc(point.position))
    .limit(PREPARE_POINTS)
    .all()
}

/** The account does not offer hosted web search. */
export function refusedSearch(e: unknown): boolean {
  return (
    e instanceof ProviderError &&
    e.kind === "unsupported" &&
    /web_search/.test(e.diagnostics.param ?? e.diagnostics.message ?? "")
  )
}

class OverTheCap extends Error {
  override name = "OverTheCap"
}

/** One call of a preparation: counted against the cap, and parsed (D123). */
async function ask<T>(
  deps: CallDeps,
  lessonId: string,
  name: string,
  input: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  extra: { tools?: Tool[]; include?: string[] } = {}
): Promise<T> {
  const { db } = deps
  const used = db
    .select({ n: lesson.prepareTokens })
    .from(lesson)
    .where(eq(lesson.id, lessonId))
    .get()!.n
  if (used > PREPARE_TOKEN_CAP)
    throw new OverTheCap(`Preparing used ${used} tokens, over its cap`)
  const registration = deps.connection.activeRegistrationId()
  if (!registration) throw new ConnectionUnavailable("not_connected")
  const done = await deps.connection.respond(
    registration,
    {
      instructions: readInstructions("prepare"),
      input: [{ role: "user", content: input }],
      text: jsonFormat(name, schema),
      ...extra,
    },
    { signal }
  )
  // The subject was deleted while the call ran: write nothing (v2.3 D4).
  signal.throwIfAborted()
  const u = (done.usage ?? {}) as Record<string, unknown>
  const spent = Number(u.input_tokens ?? 0) + Number(u.output_tokens ?? 0)
  db.update(lesson)
    .set({ prepareTokens: used + (Number.isFinite(spent) ? spent : 0) })
    .where(eq(lesson.id, lessonId))
    .run()
  const parsed = parse(schema, done.output)
  if (!parsed.ok)
    throw new Error(`The answer to "${name}" was malformed: ${parsed.why}`)
  return parsed.value
}

const pointLines = (points: { id: string; text: string }[]) =>
  points.map((p) => `[${p.id}] ${p.text}`).join("\n")

/** The pages the search chose, kept so that a retry does not search again (D119). */
function chosenPages(
  deps: CallDeps,
  lessonId: string
): { url: string; title: string }[] | null {
  const l = deps.db
    .select({ pages: lesson.preparePages })
    .from(lesson)
    .where(eq(lesson.id, lessonId))
    .get()!
  return l.pages
    ? (JSON.parse(l.pages) as { url: string; title: string }[])
    : null
}

/**
 * One run of a preparation. Ends by saving `prepared_at`, with material or
 * without; throws what the provider threw, for the job to sort (D116).
 */
export async function prepareBody(
  deps: CallDeps,
  lessonId: string,
  signal: AbortSignal
): Promise<void> {
  const { db } = deps
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()!
  const s = db.select().from(subject).where(eq(subject.id, l.subjectId)).get()!
  const points = pointsToPrepare(db, l.subjectId)
  const ids = points.map((p) => p.id)
  const fetchedHere = new Set<string>()

  // Step 1: the passages the subject keeps (D118).
  const kept = db
    .select()
    .from(source)
    .where(and(eq(source.subjectId, l.subjectId), isNotNull(source.passages)))
    .all()
  const named = new Map<string, { source: string; quote: string }>()
  const passageLines: string[] = []
  for (const row of kept)
    for (const quote of JSON.parse(row.passages!) as string[]) {
      const name = `P${named.size + 1}`
      named.set(name, { source: row.id, quote })
      passageLines.push(`${name} (${row.title}): ${quote}`)
    }
  let facts: Kept[] = []
  let cautions: string[] = []
  if (named.size && points.length)
    facts = checkStep1(
      await ask(
        deps,
        lessonId,
        "facts_from_passages",
        `Task: facts from the passages kept.\nSubject: ${s.name ?? ""}\nPoints:\n${pointLines(points)}\nPassages:\n${passageLines.join("\n")}`,
        Step1,
        signal
      ),
      ids,
      named
    )

  // Steps 2 and 3: only for the points still without a fact (D119 to D121).
  const have = new Set(facts.map((f) => f.point))
  const lacking = points.filter((p) => !have.has(p.id))
  if (lacking.length) {
    const found = await searchAndRead(
      deps,
      lessonId,
      s.name ?? "",
      lacking,
      fetchedHere,
      signal
    )
    facts = [...facts, ...found.facts]
    cautions = found.cautions
  }

  // Saved in one transaction with the end (D121, D122).
  db.transaction((tx) => {
    // What a turn beside this preparation found stays, first (v2.4 D32).
    const added = materialOf(tx as unknown as Db, lessonId).facts.filter((f) =>
      f.id.startsWith("k")
    )
    if (!facts.length) {
      if (fetchedHere.size)
        tx.delete(source)
          .where(
            and(inArray(source.id, [...fetchedHere]), isNull(source.passages))
          )
          .run()
      tx.update(lesson)
        .set({
          ...(added.length ? {} : { material: null }),
          preparedAt: deps.now(),
          prepareRunningAt: null,
        })
        .where(eq(lesson.id, lessonId))
        .run()
      return
    }
    const { material, passages } = buildMaterial(
      tx as unknown as Db,
      facts,
      cautions
    )
    for (const [id, list] of passages)
      tx.update(source)
        .set({ passages: JSON.stringify(list) })
        .where(eq(source.id, id))
        .run()
    tx.update(lesson)
      .set({
        material: JSON.stringify({
          ...material,
          facts: [...added, ...material.facts],
        }),
        preparedAt: deps.now(),
        prepareRunningAt: null,
      })
      .where(eq(lesson.id, lessonId))
      .run()
  })
  wakeLesson(lessonId)
}

async function searchAndRead(
  deps: CallDeps,
  lessonId: string,
  subjectName: string,
  lacking: { id: string; text: string }[],
  fetchedHere: Set<string>,
  signal: AbortSignal
): Promise<{ facts: Kept[]; cautions: string[] }> {
  const { db } = deps
  const none = { facts: [] as Kept[], cautions: [] as string[] }
  const subjectId = db
    .select({ id: lesson.subjectId })
    .from(lesson)
    .where(eq(lesson.id, lessonId))
    .get()!.id

  let pages = chosenPages(deps, lessonId)
  if (!pages) {
    try {
      const found = await ask(
        deps,
        lessonId,
        "find_pages",
        `Task: find pages.\nSubject: ${subjectName}\nPoints that need facts:\n${pointLines(lacking)}\nSearch the web and return at most ${MAX_PAGES} pages.`,
        Pages,
        signal,
        {
          tools: [{ type: "web_search" }],
          include: ["web_search_call.action.sources"],
        }
      )
      pages = []
      for (const p of found.pages) {
        const url = cleanSourceUrl(p.url.trim())
        const key = pageKey(url) ?? url
        if (!pages.some((q) => (pageKey(q.url) ?? q.url) === key))
          pages.push({ url, title: p.title.trim().slice(0, 200) })
        if (pages.length >= MAX_PAGES) break
      }
    } catch (error) {
      // The account does not offer search: no sources, not a failure (D119).
      if (refusedSearch(error)) return none
      throw error
    }
    db.update(lesson)
      .set({ preparePages: JSON.stringify(pages) })
      .where(eq(lesson.id, lessonId))
      .run()
  }

  // Fetch each page once; a page that cannot be read is skipped (D120).
  const readable = new Map<string, { source: string; text: string }>()
  const lines: string[] = []
  for (const p of pages) {
    let row = sourceOfPage(db, subjectId, p.url)
    if (!row) {
      let page
      try {
        page = await (deps.fetchPage ?? fetchPublic)(p.url, { signal })
      } catch {
        // A deleted subject stops here, not at the next page (v2.3 D4).
        signal.throwIfAborted()
        continue
      }
      signal.throwIfAborted()
      // Readable text first, then the cut, as in v1 (D15, D120): the first
      // 24,000 characters of a page's HTML are its menu and scripts.
      let text = page.text
      if (/html/.test(page.contentType)) {
        try {
          text = htmlToText(page.text)
        } catch {
          continue
        }
      }
      // A turn may have kept the page while it was fetched (v2.4 D32).
      row = sourceOfPage(db, subjectId, p.url)
      if (row) {
        const name = `Page ${readable.size + 1}`
        readable.set(name, { source: row.id, text: row.text })
        lines.push(`${name} (${row.title}):\n${row.text.slice(0, PAGE_CHARS)}`)
        continue
      }
      row = {
        id: randomUUID(),
        subjectId,
        url: p.url,
        title: p.title || p.url,
        text: text.slice(0, PAGE_CHARS * 2),
        passages: null,
        fetchedAt: deps.now(),
      }
      db.insert(source).values(row).run()
      fetchedHere.add(row.id)
    }
    const name = `Page ${readable.size + 1}`
    readable.set(name, { source: row.id, text: row.text })
    lines.push(`${name} (${row.title}):\n${row.text.slice(0, PAGE_CHARS)}`)
  }
  if (!readable.size) return none

  const got = await ask(
    deps,
    lessonId,
    "facts_from_pages",
    `Task: facts from pages.\nSubject: ${subjectName}\nPoints:\n${pointLines(lacking)}\n\n${lines.join("\n\n")}`,
    Step3,
    signal
  )
  return checkStep3(
    got,
    lacking.map((p) => p.id),
    new Map(
      [...readable].map(([k, v]) => [
        k,
        { source: v.source, text: v.text.slice(0, PAGE_CHARS) },
      ])
    )
  )
}
