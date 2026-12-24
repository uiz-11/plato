// What a call is given (v2 plan: What the tutor is given; decisions D64–D68).
// One function builds a call's input from one subject's rows and the two
// memory texts, so nothing of another subject can get in (FR-014).

import { and, asc, eq, isNull, lt } from "drizzle-orm"

import type { InputItem, Tool } from "@/lib/chatgpt/responses"
import type { Db } from "@/lib/db/client"
import {
  entry,
  lesson,
  point,
  subject,
  tutorMemory,
  turn,
} from "@/lib/db/schema"

import { readInstructions } from "./instructions"
import { CLOSE_NOW, measure, timeLine } from "./limits"
import { PIECE_SCHEMAS } from "./pieces"
import { materialLines, parseMaterial } from "./material"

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
      pieces: { type: "array", items: { anyOf: PIECE_SCHEMAS } },
      taught: { type: "array", items: { type: "string" } },
      agreed: { type: "string" },
      name: { type: "string" },
      close: { type: "boolean" },
    },
    required: ["pieces"],
  },
}

/** The request's own `instructions` only points at the file, which is the first developer message (D64). */
export const INSTRUCTIONS =
  "You are the tutor described in the first developer message. Act only through your tools."

/** Limits of what a call is given (plan: What the tutor is given). */
export const MEMORY_CHARS = 2000
export const OUTLINE_POINTS = 40
/** The material's limit, 3,000 tokens, counted at 4 characters a token (D66). */
export const MATERIAL_CHARS = 12_000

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
  // What is on the page that no call wrote: the learner's words, and the
  // tutor's first question of a new subject, which Plato wrote (D69).
  const take = (row: (typeof entries)[number]) => {
    if (row.who === "learner")
      out.push(user((JSON.parse(row.body) as { text: string }).text))
    else if (row.turnId === null) {
      const id = `plato-${row.id}`
      out.push(
        {
          type: "function_call",
          call_id: id,
          name: PAGE_TOOL_NAME,
          arguments: JSON.stringify({
            pieces: [{ type: row.kind, ...JSON.parse(row.body) }],
          }),
        },
        { type: "function_call_output", call_id: id, output: "Saved." }
      )
    }
  }
  let e = 0
  for (const t of turns) {
    while (e < entries.length && entries[e].id <= t.afterEntryId)
      take(entries[e++])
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
  for (; e < entries.length; e++) take(entries[e])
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

export const clip = (text: string, chars: number): string =>
  [...text].slice(0, chars).join("")

/** The learner's text, or the tutor's own notes, at most 2,000 characters (D65). */
/** The two texts as a lesson keeps them from its beginning (D65): JSON. */
export function copyOfMemory(db: Db): string {
  return JSON.stringify({
    learner: memoryOf(db, "learner"),
    notes: memoryOf(db, "notes"),
  })
}

/** What a call is given of the memory: the lesson's copy, or the texts as they are now (a meeting). */
function memoryFor(
  db: Db,
  copy: string | null
): { learner: string; notes: string } {
  if (copy) {
    try {
      const c = JSON.parse(copy) as { learner?: unknown; notes?: unknown }
      return {
        learner: typeof c.learner === "string" ? c.learner : "",
        notes: typeof c.notes === "string" ? c.notes : "",
      }
    } catch {
      // A copy that cannot be read is the texts as they are.
    }
  }
  return { learner: memoryOf(db, "learner"), notes: memoryOf(db, "notes") }
}

export function memoryOf(db: Db, kind: "learner" | "notes"): string {
  const row = db
    .select({ text: tutorMemory.text })
    .from(tutorMemory)
    .where(eq(tutorMemory.kind, kind))
    .get()
  return clip(row?.text ?? "", MEMORY_CHARS)
}

type PointRow = typeof point.$inferSelect

/**
 * The points the tutor is shown, at most 40 (D67): every point not taught
 * first, then the taught points due for review, then the most recently taught,
 * until 40; in the outline's order.
 */
export function shownPoints(all: PointRow[], day: string): PointRow[] {
  const byPosition = (a: PointRow, b: PointRow) => a.position - b.position
  const untaught = all.filter((p) => !p.taughtDay).sort(byPosition)
  const taught = all.filter((p) => p.taughtDay)
  const due = taught
    .filter((p) => p.dueDay !== null && p.dueDay <= day)
    .sort(byPosition)
  const recent = taught
    .filter((p) => !due.includes(p))
    .sort(
      (a, b) =>
        (b.taughtDay ?? "").localeCompare(a.taughtDay ?? "") ||
        b.position - a.position
    )
  return [...untaught, ...due, ...recent]
    .slice(0, OUTLINE_POINTS)
    .sort(byPosition)
}

/**
 * The ids of the untaught points the tutor is shown (D67, D74): untaught points
 * come first in what it is shown, so these are the first 40 of them in order.
 * Taught points are never removed by an outline change, so only these matter.
 */
export function shownPointIds(db: Db, subjectId: string): Set<string> {
  return new Set(
    db
      .select({ id: point.id })
      .from(point)
      .where(and(eq(point.subjectId, subjectId), isNull(point.taughtDay)))
      .orderBy(asc(point.position))
      .limit(OUTLINE_POINTS)
      .all()
      .map((p) => p.id)
  )
}

/** The outline as the tutor reads it: each point with taught or not, last grade, due or not (D67). */
export function outlineText(db: Db, subjectId: string, day: string): string {
  const s = db.select().from(subject).where(eq(subject.id, subjectId)).get()
  const all = db
    .select()
    .from(point)
    .where(eq(point.subjectId, subjectId))
    .orderBy(asc(point.position))
    .all()
  const lines = shownPoints(all, day).map((p) => {
    const bits = [
      p.taughtDay ? "taught" : "not taught",
      ...(p.lastGrade ? [`last grade: ${p.lastGrade}`] : []),
      ...(p.taughtDay && p.dueDay !== null && p.dueDay <= day
        ? ["due for review"]
        : []),
    ]
    return `${p.position}. [${p.id}] ${p.text} (${bits.join(", ")})`
  })
  const more =
    all.length > OUTLINE_POINTS
      ? [`(${all.length - OUTLINE_POINTS} more points are not shown)`]
      : []
  return [
    `Subject: ${s?.name ?? "not named yet"}`,
    `The outline:${all.length ? "" : " none yet"}`,
    ...lines,
    ...more,
    `Left out: ${s?.leftOut || "nothing said"}`,
    `Lesson length: ${s?.lessonMinutes ? `${s.lessonMinutes} minutes` : "not agreed yet"}`,
  ].join("\n")
}

/** The latest note of an earlier lesson of this subject, if one was saved. */
function lastNote(db: Db, subjectId: string, number: number): string | null {
  const row = db
    .select({ note: lesson.note })
    .from(lesson)
    .where(and(eq(lesson.subjectId, subjectId), lt(lesson.number, number)))
    .orderBy(asc(lesson.number))
    .all()
    .filter((l) => l.note !== null)
    .at(-1)
  return row?.note ?? null
}

export interface Request {
  instructions: string
  input: InputItem[]
  /** The ids of the facts whose lines the input holds (v2.4 D31). */
  included: ReadonlySet<string>
}

/** The material, or the word that there is none, and the request to correct (D122, D124, D126). */
function materialMessages(
  db: Db,
  l: typeof lesson.$inferSelect,
  included: Set<string>
): InputItem[] {
  const m = parseMaterial(l.material)
  if (!m || !m.facts.length) {
    // Told once preparing has ended without material, or failed (D122).
    return l.preparedAt !== null || l.prepareFailure !== null
      ? [developer(NO_SOURCES)]
      : []
  }
  // Preparing's facts and the cautions take their room first; a fact found
  // in the lesson takes what is left (v2.4 D23).
  const all = materialLines(db, m)
  const first = all.flatMap((_, i) =>
    !m.facts[i] || prepared(m.facts[i]) ? [i] : []
  )
  const fits = new Set<number>()
  let used = 0
  for (const i of first) {
    if (used + all[i].length > MATERIAL_CHARS) break
    fits.add(i)
    used += all[i].length + 1
  }
  m.facts.forEach((f, i) => {
    if (prepared(f) || used + all[i].length > MATERIAL_CHARS) return
    fits.add(i)
    used += all[i].length + 1
  })
  const lines = all.filter((_, i) => fits.has(i))
  m.facts.forEach((f, i) => {
    if (fits.has(i)) included.add(f.id)
  })
  const out = [
    developer(
      `The material for this lesson. Write a fact's id in square brackets after the sentence it supports:\n${lines.join("\n")}`
    ),
  ]
  // The material came while the lesson went on: say so once (D126).
  if (!l.materialGiven && m.facts.some(prepared) && hasTutorPiece(db, l.id))
    out.push(developer(MATERIAL_ARRIVED))
  return out
}

/** Whether a request built now carries the lesson's material (D126). */
export function carriesMaterial(db: Db, lessonId: string): boolean {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()
  return parseMaterial(l?.material ?? null)?.facts.some(prepared) ?? false
}

/** A fact of preparing's, not one found in the lesson (v2.4 D23). */
const prepared = (f: { id: string }) => f.id.startsWith("f")

const hasTutorPiece = (db: Db, lessonId: string) =>
  db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), eq(entry.who, "tutor")))
    .get() !== undefined

export const NO_SOURCES =
  "This lesson has no sources: nothing was found to check it against. Say so at the start, once, in a sentence, and say that what you teach comes from your own knowledge."
export const MATERIAL_ARRIVED =
  "The material above arrived while the lesson was going on. If anything you said earlier is contradicted by it, say so in your next piece and correct it."

/**
 * Everything one call is given, in this order, so that what never changes
 * comes first (D64): the instruction file, what is known about the learner,
 * the tutor's notes, the outline, the last note, the material, the lesson so
 * far. The meeting has its file, and a lesson its own.
 */
export function buildRequest(db: Db, lessonId: string, day: string): Request {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()!
  const copy = memoryFor(db, l.startedAt === null ? null : l.memoryCopy)
  const input: InputItem[] = [
    developer(readInstructions(l.agreedAt === null ? "meeting" : "lesson")),
    developer(
      `What is known about the learner (they can correct it in Settings):\n${copy.learner || "Nothing yet."}`
    ),
    developer(
      `Your own notes on how to teach this learner:\n${copy.notes || "Nothing yet."}`
    ),
    developer(outlineText(db, l.subjectId, day)),
  ]
  const note = lastNote(db, l.subjectId, l.number)
  if (note) input.push(developer(`The note of the last lesson:\n${note}`))
  const included = new Set<string>()
  input.push(...materialMessages(db, l, included))
  input.push(...historyOf(db, lessonId))
  // Last, so that what comes before it stays the same from call to call: the
  // time left in every turn of a lesson, and on the last one the close (D94).
  if (l.agreedAt !== null && l.startedAt !== null) {
    const m = measure(db, l)
    input.push(developer(timeLine(m)))
    if (l.finalTurn) input.push(developer(CLOSE_NOW))
  }
  return { instructions: INSTRUCTIONS, input, included }
}
