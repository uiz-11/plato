import { describe, expect, it } from "vitest"
import { z } from "zod"

import { jsonFormat, parse } from "./json"

// Asking the model for JSON, kept by the plan (What stays of the courses' code).
// The old builder's sources answer, copied from its removed outputs.ts as these tests' schema.

const Text = z.string().trim().min(1)
const QId = z.enum(["q1", "q2", "q3", "q4", "q5"])
const SOURCE_DATE =
  "The date the page shows, as YYYY, YYYY-MM or YYYY-MM-DD. Never words such as n.d. or unknown: leave out a page with no date."

const SourcesOut = z.strictObject({
  sources: z.array(
    z.strictObject({
      url: Text,
      title: Text,
      publisher: Text,
      // Strict outputs drop `pattern`, so the description carries the
      // format to the model (issue #62).
      date: z
        .string()
        .regex(
          /^\d{4}(-\d{2}(-\d{2})?)?$/,
          "must be YYYY, YYYY-MM or YYYY-MM-DD"
        )
        .describe(SOURCE_DATE),
      /** For contested topics: the position the source argues. */
      position: Text.nullable(),
      keyQuestions: z.array(QId),
    })
  ),
  /** Learner-named sources not used, each with a one-line reason. */
  declined: z.array(z.strictObject({ url: Text, reason: Text })),
})

describe("jsonFormat", () => {
  it("drops loose keywords but keeps fields with those names", () => {
    const schema = jsonFormat(
      "t",
      z.strictObject({ format: z.string().min(3), pattern: z.string() })
    ).format.schema as Record<string, Record<string, unknown>>
    expect(Object.keys(schema.properties)).toEqual(["format", "pattern"])
    expect(schema.properties.format).toEqual({ type: "string" })
    expect(schema.required).toEqual(["format", "pattern"])
    expect(schema.additionalProperties).toBe(false)
  })
})

describe("parse", () => {
  const msg = (text: string) => ({
    type: "message",
    content: [{ type: "output_text", text }],
  })
  const source = {
    url: "https://example.com/a",
    title: "A",
    publisher: "Example",
    date: "2024-05",
    position: null,
    keyQuestions: ["q1"],
  }
  const answer = JSON.stringify({ sources: [source], declined: [] })

  it("reads an answer split by a search into more than one message", () => {
    const r = parse(SourcesOut, [
      msg("Searching for sources."),
      { type: "web_search_call", status: "completed" },
      msg(answer),
    ])
    expect(r.ok && r.value.sources[0].url).toBe("https://example.com/a")
  })

  it("ignores a code fence around the JSON", () => {
    expect(parse(SourcesOut, [msg("```json\n" + answer + "\n```")]).ok).toBe(
      true
    )
  })

  it("names the fields that failed, so the retry can fix them", () => {
    const bad = {
      sources: [{ ...source, date: "n.d.", publisher: " " }],
      declined: [],
    }
    const r = parse(SourcesOut, [msg(JSON.stringify(bad))])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.why).toContain("sources.0.publisher")
    expect(r.why).toContain(
      "sources.0.date must be YYYY, YYYY-MM or YYYY-MM-DD"
    )
  })

  it("reports the final message's problems, not an earlier one's", () => {
    const bad = JSON.stringify({
      sources: [{ ...source, date: "n.d." }],
      declined: [],
    })
    const r = parse(SourcesOut, [msg("{}"), msg(bad)])
    expect(!r.ok && r.why).toMatch(/^sources\.0\.date/)
  })

  it("ignores a one-line code fence, and cuts a long issue short", () => {
    expect(parse(SourcesOut, [msg("```json " + answer + "```")]).ok).toBe(true)
    const r = parse(SourcesOut, [
      msg(JSON.stringify({ sources: [], declined: [], ["x".repeat(500)]: 1 })),
    ])
    expect(!r.ok && r.why.length).toBeLessThanOrEqual(160)
  })

  it("says when the answer is not JSON at all", () => {
    expect(parse(SourcesOut, [msg("Here are some sources")])).toEqual({
      ok: false,
      why: "it was not JSON",
    })
  })

  it("sends the date format to the model as a description", () => {
    const schema = jsonFormat("s", SourcesOut).format.schema as {
      properties: {
        sources: { items: { properties: { date: Record<string, unknown> } } }
      }
    }
    const date = schema.properties.sources.items.properties.date
    expect(date.pattern).toBeUndefined()
    expect(date.description).toMatch(/YYYY-MM-DD/)
  })
})
