// What a call is given (v2 plan: What the tutor is given). T001 builds the
// history from the page; the instruction files and the other parts are T005's.

import { asc, eq } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, turn } from "@/lib/db/schema"
import type { InputItem, Tool } from "@/lib/chatgpt/responses"

export const PAGE_TOOL_NAME = "page"

/** The one tool the tutor answers through (plan: A turn). */
export const PAGE_TOOL: Tool = {
  type: "function",
  name: PAGE_TOOL_NAME,
  description:
    "Write the next pieces of the lesson's page. The learner sees each piece as it is finished.",
  strict: false,
  parameters: {
    type: "object",
    properties: {
      pieces: { type: "array", items: { type: "object" } },
      taught: { type: "array", items: { type: "string" } },
      agreed: { type: "string" },
      name: { type: "string" },
      close: { type: "boolean" },
    },
    required: ["pieces"],
  },
}

// Replaced by the instruction files at T005.
export const PLACEHOLDER_INSTRUCTIONS =
  "You are a tutor. Answer only through the page tool, one explanation at a time, and end each turn with a question."

const user = (text: string): InputItem => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
})

export const developer = (text: string): InputItem => ({
  type: "message",
  role: "developer",
  content: [{ type: "input_text", text }],
})

/**
 * The lesson so far, from what is on the page: the learner's words, and each
 * call as the `page` call with the pieces that were saved, so that a stopped
 * or failed call is told as it stands (plan: Stop).
 */
export function historyOf(db: Db, lessonId: string): InputItem[] {
  const entries = db
    .select()
    .from(entry)
    .where(eq(entry.lessonId, lessonId))
    .orderBy(asc(entry.id))
    .all()
  const turns = db
    .select()
    .from(turn)
    .where(eq(turn.lessonId, lessonId))
    .orderBy(asc(turn.seq))
    .all()
  const out: InputItem[] = []
  let e = 0
  for (const t of turns) {
    while (e < entries.length && entries[e].id <= t.afterEntryId) {
      const row = entries[e++]
      if (row.who === "learner")
        out.push(user((JSON.parse(row.body) as { text: string }).text))
    }
    const pieces = entries
      .filter((row) => row.turnId === t.id)
      .map((row) => ({ type: row.kind, ...JSON.parse(row.body) }))
    if (!pieces.length) continue
    out.push({
      type: "function_call",
      call_id: t.id,
      name: PAGE_TOOL_NAME,
      arguments: JSON.stringify({ pieces }),
    })
    out.push({
      type: "function_call_output",
      call_id: t.id,
      output:
        t.state === "stopped"
          ? "The learner stopped you after these pieces."
          : t.state === "failed"
            ? "The call ended here; only these pieces were saved."
            : "Saved.",
    })
  }
  for (; e < entries.length; e++)
    if (entries[e].who === "learner")
      out.push(user((JSON.parse(entries[e].body) as { text: string }).text))
  return out
}

/** What the call before `turnId` had refused (D6), as one note, or null. */
export function refusedNote(
  db: Db,
  lessonId: string,
  turnId: string
): string | null {
  const before = db
    .select({ refused: turn.refused, id: turn.id })
    .from(turn)
    .where(eq(turn.lessonId, lessonId))
    .orderBy(asc(turn.seq))
    .all()
  const at = before.findIndex((t) => t.id === turnId)
  const last = before[at - 1]
  if (!last?.refused) return null
  const reasons = JSON.parse(last.refused) as string[]
  if (!reasons.length) return null
  return `Plato refused ${reasons.length} piece(s) of your last turn and did not show them: ${reasons.join("; ")}.`
}
