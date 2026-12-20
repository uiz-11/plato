// Asking the model for JSON (plan: What stays of the courses' code): the
// Responses format for a zod schema, and reading the answer back as it.

import { z } from "zod"

import { outputText } from "@/lib/chatgpt/responses"

// Keywords strict structured outputs may reject; zod still enforces them.
const LOOSE = new Set([
  "$schema",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
  "format",
])

/** Drops `LOOSE` keywords from schema nodes; `properties` keys are names. */
function strictSchema(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strictSchema)
  if (!v || typeof v !== "object") return v
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => !LOOSE.has(k))
      .map(([k, x]) => [
        k,
        k === "properties" && x && typeof x === "object"
          ? Object.fromEntries(
              Object.entries(x).map(([name, sub]) => [name, strictSchema(sub)])
            )
          : strictSchema(x),
      ])
  )
}

/** A Responses `text.format` for `schema`. Fields must all be required. */
export function jsonFormat(name: string, schema: z.ZodType) {
  return {
    format: {
      type: "json_schema",
      name,
      strict: true,
      schema: strictSchema(z.toJSONSchema(schema)),
    },
  }
}

/** Issues named in a malformed answer, at most; enough for the retry. */
const MAX_ISSUES = 3
/** Characters of one issue: its text can quote keys the model made up. */
const ISSUE_CHARS = 160

/**
 * The answer as `schema`. With hosted search the model may answer in more
 * than one message (issue #62), so each message's text is tried too, last
 * first, and a Markdown code fence around the JSON is ignored. On failure,
 * `why` names the problem so the retry can fix it.
 */
export function parse<T>(
  schema: z.ZodType<T>,
  output: readonly Record<string, unknown>[]
): { ok: true; value: T } | { ok: false; why: string } {
  const texts = [
    outputText(output),
    ...output
      .filter((i) => i.type === "message")
      .map((i) => outputText([i]))
      .reverse(),
  ]
  let why: string | null = null
  for (const text of new Set(texts)) {
    let json: unknown
    try {
      json = JSON.parse(unfence(text))
    } catch {
      continue
    }
    const r = schema.safeParse(json)
    if (r.success) return { ok: true, value: r.data }
    // The whole answer, else the final message, says what to fix.
    why ??= issues(r.error)
  }
  return { ok: false, why: why ?? "it was not JSON" }
}

const unfence = (s: string) =>
  s
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1")
    .trim()

function issues(e: z.ZodError): string {
  const list = e.issues.map((i) =>
    `${i.path.length ? i.path.join(".") : "the answer"} ${i.message}`.slice(
      0,
      ISSUE_CHARS
    )
  )
  const more = list.length - MAX_ISSUES
  return (
    list.slice(0, MAX_ISSUES).join("; ") +
    (more > 0 ? `; and ${more} more` : "")
  )
}
