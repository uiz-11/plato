// The four tools of a lesson's turn (v2.4 plan: The tools, Search; decisions
// D27–D31, D33). What each needs around it is in lookups.ts.

import { eq } from "drizzle-orm"

import { ConnectionUnavailable } from "@/lib/chatgpt/connection"
import { ProviderError, type FailureKind } from "@/lib/chatgpt/errors"
import { cleanSourceUrl, type CompletedResponse } from "@/lib/chatgpt/responses"
import { source } from "@/lib/db/schema"

import {
  idOf,
  materialOf,
  nextId,
  passagesOf,
  sourceOfPage,
  type ReadPage,
} from "./finds"
import { clip } from "./context"
import type { Lookup, LookupContext, LookupResult } from "./lookups"
import { matcher } from "./match"
import { PAGE_CHARS } from "./material"
import { refusedSearch } from "./prepare"
import { htmlToText, quoteFound } from "./quotes"
import { pageKey } from "./same-page"
import { AddressError } from "./web"

export const SEARCH_RESULTS = 13
export const SEARCH_MS = 30_000
/** The most passages `look_in_kept` gives (D21). */
export const KEPT_RESULTS = 10
/** The most characters of a found fact's line in the material. */
export const FACT_CHARS = 500

export const SEARCH_LINE = "Search the web for the query in the user's message."
export const NOTHING_KEPT = "Nothing kept matches."
export const NOTHING_FOUND = "The search found nothing."

const ok = (output: string): LookupResult => ({ outcome: "ok", output })
const failed = (reason: string, output: string): LookupResult => ({
  outcome: "failed",
  reason,
  output,
})
const refused = (reason: string, output: string): LookupResult => ({
  outcome: "refused",
  reason,
  output,
})

/** A found fact's text as the material holds it: one line, not a long one. */
const factLine = (text: string) =>
  clip(text.replace(/\s+/g, " ").trim(), FACT_CHARS)

/** The named arguments as strings with something in them, or null. */
const strings =
  <K extends string>(...names: K[]) =>
  (args: unknown): Record<K, string> | null => {
    const given = args as Record<string, unknown> | null
    const out = {} as Record<K, string>
    for (const name of names) {
      const value = given?.[name]
      if (typeof value !== "string" || !value.trim()) return null
      out[name] = value.trim()
    }
    return out
  }

const wire = (name: string, description: string, names: string[]) => ({
  type: "function",
  name,
  description,
  strict: false,
  parameters: {
    type: "object",
    properties: Object.fromEntries(names.map((n) => [n, { type: "string" }])),
    required: names,
  },
})

const lookInKept: Lookup = {
  tool: wire(
    "look_in_kept",
    "Look in the passages already kept for this subject. Give a few key words.",
    ["query"]
  ),
  kind: "kept",
  web: false,
  parse: strings("query"),
  query: (parsed) => (parsed as { query: string }).query,
  async run(parsed, context) {
    const { db, lessonId, subjectId, finds } = context
    const match = matcher((parsed as { query: string }).query)
    if (!match) return ok(NOTHING_KEPT)
    // Left out by source and place, not by text: only what the request holds.
    const inMaterial = new Map(
      materialOf(db, lessonId).facts.map((f) => [
        `${f.source} ${f.passage}`,
        f.id,
      ])
    )
    const found = db
      .select()
      .from(source)
      .where(eq(source.subjectId, subjectId))
      .all()
      .flatMap((row) =>
        passagesOf(row.passages).flatMap((passage, place) => {
          const hit = match(passage)
          const id = inMaterial.get(`${row.id} ${place}`)
          return !hit || (id && finds.included.has(id))
            ? []
            : [{ row, passage, place, id, whole: hit.whole }]
        })
      )
      .sort(
        (a, b) =>
          Number(b.whole) - Number(a.whole) ||
          b.row.fetchedAt - a.row.fetchedAt ||
          a.place - b.place
      )
    if (!found.length) return ok(NOTHING_KEPT)
    const lines = found.slice(0, KEPT_RESULTS).map((f) => {
      let id = f.id ?? idOf(db, lessonId, finds, f.row.url, f.passage)
      if (!id) {
        id = nextId(db, lessonId, finds)
        finds.facts.push({
          id,
          text: factLine(f.passage),
          passage: f.passage,
          url: f.row.url,
          title: f.row.title,
          pageText: f.row.text,
          keep: false,
        })
      }
      return `${id} (${f.row.title}, ${f.row.url}): ${f.passage}`
    })
    const more = found.length - lines.length
    if (more)
      lines.push(
        `${more} more passages match and are not given. Add words and look again.`
      )
    return ok(lines.join("\n"))
  },
}

/** The errors of a search that end the turn, as they would a step (D27). */
const ENDS_TURN: ReadonlySet<FailureKind> = new Set([
  "usage_limit",
  "not_eligible",
  "plan_usage_off",
  "needs_reconnecting",
  "configuration",
])

/** The addresses a search returned, one for each page, with their titles. */
function resultsOf(output: CompletedResponse["output"]) {
  const titles = new Map<string, string>()
  const addresses: string[] = []
  for (const item of output as {
    type?: string
    action?: { sources?: { url?: unknown }[] }
    content?: {
      annotations?: { type?: string; url?: unknown; title?: unknown }[]
    }[]
  }[]) {
    if (item.type === "web_search_call")
      for (const s of item.action?.sources ?? [])
        if (typeof s.url === "string") addresses.push(s.url)
    if (item.type === "message")
      for (const part of item.content ?? [])
        for (const a of part.annotations ?? []) {
          if (a.type !== "url_citation" || typeof a.url !== "string") continue
          const key = pageKey(a.url)
          if (key && typeof a.title === "string" && a.title.trim())
            titles.set(key, a.title.trim().slice(0, 200))
        }
  }
  const results = new Map<string, { url: string; title: string }>()
  for (const address of addresses) {
    const url = cleanSourceUrl(address.trim())
    const key = pageKey(url)
    if (!key || results.has(key)) continue
    results.set(key, {
      url,
      title: titles.get(key) ?? (new URL(url).hostname || url),
    })
    if (results.size >= SEARCH_RESULTS) break
  }
  return results
}

const searchWeb: Lookup = {
  tool: wire("search_web", "Search the web. Returns titles and addresses.", [
    "query",
  ]),
  kind: "search",
  web: true,
  parse: strings("query"),
  query: (parsed) => (parsed as { query: string }).query,
  async run(parsed, context) {
    const { query } = parsed as { query: string }
    const limit = AbortSignal.timeout(context.searchMs)
    let done: CompletedResponse
    try {
      done = await context.ask(
        {
          instructions: SEARCH_LINE,
          input: [
            {
              type: "message",
              role: "user",
              content: [{ type: "input_text", text: query }],
            },
          ],
          tools: [{ type: "web_search" }],
          include: ["web_search_call.action.sources"],
        },
        AbortSignal.any([context.signal, limit])
      )
    } catch (error) {
      context.signal.throwIfAborted()
      if (limit.aborted) return failed("timeout", "The search took too long.")
      if (refusedSearch(error))
        return refused(
          "search_unavailable",
          "Search is not available for this account."
        )
      if (
        error instanceof ConnectionUnavailable ||
        (error instanceof ProviderError && ENDS_TURN.has(error.kind))
      )
        throw error
      return failed("search_failed", "The search failed.")
    }
    context.signal.throwIfAborted()
    if (!done.output.some((i) => i.type === "web_search_call"))
      return failed("not_run", "The search was not run.")
    const results = resultsOf(done.output)
    for (const [key, result] of results)
      if (!context.finds.searched.has(key))
        context.finds.searched.set(key, result)
    return ok(
      results.size
        ? [...results.values()].map((r) => `${r.title}: ${r.url}`).join("\n")
        : NOTHING_FOUND
    )
  },
}

class TooLarge extends Error {}

/** A kept page's text, else the page fetched and read (D30). */
async function load(
  hit: { url: string; title: string },
  context: LookupContext
): Promise<ReadPage> {
  const kept = sourceOfPage(context.db, context.subjectId, hit.url)
  if (kept) return { url: hit.url, title: kept.title, text: kept.text }
  const page = await context.fetchPage(hit.url, { signal: context.signal })
  context.signal.throwIfAborted()
  if (page.truncated) throw new TooLarge()
  // Readable text first, then the cut, as preparing does.
  const text = /html/.test(page.contentType) ? htmlToText(page.text) : page.text
  return { ...hit, text: text.slice(0, PAGE_CHARS * 2) }
}

const readPage: Lookup = {
  tool: wire("read_page", "Read a page that a search of this turn returned.", [
    "url",
  ]),
  kind: "page",
  web: true,
  parse: strings("url"),
  query: (parsed) => (parsed as { url: string }).url,
  async run(parsed, context) {
    const { finds, step } = context
    const key = pageKey((parsed as { url: string }).url)
    const hit = key === null ? undefined : finds.searched.get(key)
    if (!hit)
      return refused(
        "not_searched",
        "Not read: no search of this turn returned this address. Search first, or look in what is kept."
      )
    let reading = finds.reads.get(key!)
    if (!reading) {
      reading = load(hit, context)
      finds.reads.set(key!, reading)
      // A read that failed can be asked for again.
      reading.catch(() => finds.reads.delete(key!))
    }
    let page: ReadPage
    try {
      page = await reading
    } catch (error) {
      context.signal.throwIfAborted()
      if (error instanceof AddressError)
        return refused("address", "Not read: this address is not allowed.")
      if (error instanceof TooLarge)
        return failed("too_large", "The page is too large to read.")
      return failed("unreadable", "The page could not be read.")
    }
    if (!finds.read.has(key!)) finds.read.set(key!, { ...page, step })
    return ok(`${page.title}\n\n${page.text.slice(0, PAGE_CHARS)}`)
  },
}

const keepFact: Lookup = {
  tool: wire(
    "keep_fact",
    "Keep a fact of a page read in this turn, to cite it. The quote is the page's own words.",
    ["url", "quote", "text"]
  ),
  kind: "keep",
  web: false,
  parse: strings("url", "quote", "text"),
  query: (parsed) => (parsed as { url: string }).url,
  async run(parsed, context) {
    const { db, lessonId, finds, step } = context
    const { url, quote, text } = parsed as Record<
      "url" | "quote" | "text",
      string
    >
    const key = pageKey(url)
    const page = key === null ? undefined : finds.read.get(key)
    // Read in an earlier step: the tutor has seen it (D26).
    if (!page || page.step >= step)
      return refused(
        "not_read",
        "Not kept: read this page with read_page in this turn first."
      )
    if (!quoteFound(quote, page.text.slice(0, PAGE_CHARS)))
      return refused(
        "quote_not_found",
        "Not kept: these words are not on the page. Quote at least a short sentence as the page has it."
      )
    let id = idOf(db, lessonId, finds, page.url, quote)
    const held = finds.facts.find((f) => f.id === id)
    if (held) held.keep = true
    if (!id) {
      id = nextId(db, lessonId, finds)
      finds.facts.push({
        id,
        text: factLine(text),
        passage: quote,
        url: page.url,
        title: page.title,
        pageText: page.text,
        keep: true,
      })
    }
    return ok(
      `Kept as ${id}. Write [${id}] after the sentence it supports, in a later page call.`
    )
  },
}

export const LOOKUPS: Lookup[] = [lookInKept, searchWeb, readPage, keepFact]
