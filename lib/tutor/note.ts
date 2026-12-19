// The note after a lesson, and what is recorded with it (v2 plan: After the
// lesson; decisions D100–D111): the request, the check of what comes back, and
// the one transaction that saves it.

import { asc, eq } from "drizzle-orm"

import type { InputItem, Tool } from "@/lib/chatgpt/responses"
import type { Db } from "@/lib/db/client"
import { entry, lesson, point, tutorMemory, turn } from "@/lib/db/schema"
import { applyReview, initialSchedule } from "@/lib/engine/schedule"
import type { Day, Grade } from "@/lib/engine/types"

import { clip, developer, memoryOf, outlineText } from "./context"
import { readInstructions } from "./instructions"
import { applyMemoryUpdate, roomOf, type MemoryUpdate } from "./memory"

export const AFTER_TOOL_NAME = "after"

/** The one tool the note call answers through (D109). */
export const AFTER_TOOL: Tool = {
  type: "function",
  name: AFTER_TOOL_NAME,
  description:
    "Give the note of the lesson that ended, the grades of the points, and the changes to what you know about the learner.",
  strict: false,
  parameters: {
    type: "object",
    properties: {
      diagram: { type: ["integer", "null"] },
      explanation: { type: ["string", "null"] },
      stuck: { type: ["string", "null"] },
      said: { type: "array", items: { type: "integer" } },
      question: { type: "string" },
      grades: {
        type: "array",
        items: {
          type: "object",
          properties: {
            point: { type: "string" },
            grade: { type: "string", enum: ["remembered", "partly", "forgot"] },
            quote: { type: "string" },
          },
          required: ["point", "grade", "quote"],
        },
      },
      memory: { type: "object" },
    },
    required: ["question"],
  },
}

/** What a note holds (D106). The entries are named, not copied. */
export interface Note {
  diagram: number | null
  explanation: string | null
  stuck: string | null
  said: number[]
  question: string
}

export interface Checked {
  note: Note
  grades: { point: string; grade: Grade }[]
  memory: { learner: MemoryUpdate; notes: MemoryUpdate }
}

/** The question when the tutor sent none (D106). */
export const NO_QUESTION =
  "What is one thing from this lesson you could explain to someone else?"
const PART_CHARS = 2000
const QUESTION_CHARS = 500
const ENTRY_CHARS = 1500

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const GRADES = new Set(["remembered", "partly", "forgot"])

/** The points the lesson's turns completed (D107). */
export function taughtIn(db: Db, lessonId: string): Set<string> {
  const out = new Set<string>()
  for (const t of db
    .select({ taught: turn.taught })
    .from(turn)
    .where(eq(turn.lessonId, lessonId))
    .all()) {
    if (!t.taught) continue
    try {
      for (const id of JSON.parse(t.taught) as unknown[])
        if (typeof id === "string") out.add(id)
    } catch {
      // A turn that left no readable list taught nothing.
    }
  }
  return out
}

const text = (v: unknown, chars: number): string | null => {
  if (typeof v !== "string") return null
  const t = v.trim()
  return t === "" ? null : [...t].slice(0, chars).join("")
}

function updateOf(v: unknown): MemoryUpdate {
  const r = isRecord(v) ? v : {}
  const add = Array.isArray(r.add)
    ? r.add.filter((x): x is string => typeof x === "string")
    : []
  const replace = (Array.isArray(r.replace) ? r.replace : []).flatMap((x) =>
    isRecord(x) && typeof x.old === "string" && typeof x.new === "string"
      ? [{ old: x.old, new: x.new }]
      : []
  )
  return { add, replace }
}

/**
 * Checks what the note call returned (D106, D108). A part that is wrong is
 * dropped without failing the rest; the question is always there.
 */
export function checkAfter(db: Db, lessonId: string, raw: unknown): Checked {
  const args = isRecord(raw) ? raw : {}
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()!
  const entries = db
    .select()
    .from(entry)
    .where(eq(entry.lessonId, lessonId))
    .orderBy(asc(entry.id))
    .all()
  const byId = new Map(entries.map((e) => [e.id, e]))
  const diagramId = typeof args.diagram === "number" ? args.diagram : null
  const d = diagramId === null ? undefined : byId.get(diagramId)
  const diagram = d && d.who === "tutor" && d.kind === "diagram" ? d.id : null
  const said = [
    ...new Set(
      (Array.isArray(args.said) ? args.said : []).filter(
        (x): x is number => typeof x === "number"
      )
    ),
  ]
    .filter((id) => byId.get(id)?.who === "learner")
    .sort((a, b) => a - b)
  const note: Note = {
    diagram,
    explanation: text(args.explanation, PART_CHARS),
    stuck: text(args.stuck, PART_CHARS),
    said,
    question: text(args.question, QUESTION_CHARS) ?? NO_QUESTION,
  }
  // Grades: the words are the learner's, said after a piece about the point
  // (D108); a grade of a point that is not taught is dropped when the marks are
  // made (`applyAfter`). A point graded twice takes the last grade.
  const points = new Map(
    db
      .select()
      .from(point)
      .where(eq(point.subjectId, l.subjectId))
      .all()
      .map((p) => [p.id, p])
  )
  const learnerWords = entries
    .filter((e) => e.who === "learner")
    .map((e) => ({
      id: e.id,
      text: (JSON.parse(e.body) as { text?: string }).text ?? "",
    }))
  const grades = new Map<string, Grade>()
  for (const g of Array.isArray(args.grades) ? args.grades : []) {
    if (!isRecord(g)) continue
    const p = typeof g.point === "string" ? points.get(g.point) : undefined
    const quote = typeof g.quote === "string" ? g.quote.trim() : ""
    if (
      !p ||
      quote === "" ||
      typeof g.grade !== "string" ||
      !GRADES.has(g.grade)
    )
      continue
    const about = entries.find((e) => e.who === "tutor" && e.pointId === p.id)
    if (!about) continue
    if (learnerWords.some((w) => w.id > about.id && w.text.includes(quote)))
      grades.set(p.id, g.grade as Grade)
  }
  const mem = isRecord(args.memory) ? args.memory : {}
  return {
    note,
    grades: [...grades].map(([point, grade]) => ({ point, grade })),
    memory: { learner: updateOf(mem.learner), notes: updateOf(mem.notes) },
  }
}

/** The request of the note call (D109). */
export function buildAfterRequest(
  db: Db,
  lessonId: string,
  day: Day
): { instructions: string; input: InputItem[] } {
  const l = db.select().from(lesson).where(eq(lesson.id, lessonId)).get()!
  const learnerText = memoryOf(db, "learner")
  const notesText = memoryOf(db, "notes")
  const taught = [...taughtIn(db, lessonId)]
  const entries = db
    .select()
    .from(entry)
    .where(eq(entry.lessonId, lessonId))
    .orderBy(asc(entry.id))
    .all()
  const lines = entries.map((e) => {
    const body = JSON.parse(e.body) as Record<string, unknown>
    const words =
      typeof body.text === "string" ? body.text : JSON.stringify(body)
    const about = e.pointId ? `, about point ${e.pointId}` : ""
    const who = e.who === "learner" ? "learner" : `tutor ${e.kind}${about}`
    return `Entry ${e.id} (${who}): ${clip(words, ENTRY_CHARS)}`
  })
  const input: InputItem[] = [
    developer(readInstructions("after")),
    developer(
      `What is known about the learner (${roomOf(learnerText)} characters of room left):\n${learnerText || "Nothing yet."}`
    ),
    developer(
      `Your own notes on how to teach this learner (${roomOf(notesText)} characters of room left):\n${notesText || "Nothing yet."}`
    ),
    developer(
      `${outlineText(db, l.subjectId, day)}\nPoints you called taught in this lesson: ${taught.length ? taught.join(", ") : "none"}.`
    ),
    developer(`The lesson, entry by entry:\n${lines.join("\n")}`),
    developer("The lesson has ended. Write its note now."),
  ]
  return {
    instructions:
      "You are the tutor described in the first developer message. Act only through the after tool.",
    input,
  }
}

/**
 * Saves the note, the marks, the grades and the memory in one transaction
 * (D100–D108). The memory is applied to the text as it is now. Returns false
 * when the lesson already has its note.
 */
export function applyAfter(
  db: Db,
  lessonId: string,
  checked: Checked,
  day: Day,
  at: number
): boolean {
  return db.transaction((tx) => {
    const t = tx as unknown as Db
    const l = t.select().from(lesson).where(eq(lesson.id, lessonId)).get()
    if (!l || l.noteSavedAt !== null) return false
    const taughtNow = taughtIn(t, lessonId)
    const grade = new Map(checked.grades.map((g) => [g.point, g.grade]))
    for (const p of t
      .select()
      .from(point)
      .where(eq(point.subjectId, l.subjectId))
      .all()) {
      const g = grade.get(p.id) ?? null
      if (p.taughtDay === null) {
        if (!taughtNow.has(p.id)) continue
        const s = initialSchedule(g === "remembered", day)
        t.update(point)
          .set({
            taughtDay: day,
            lessonDay: s.lessonDay,
            dueDay: s.dueDay,
            intervalDays: s.intervalDays,
            ease: s.ease,
            lastEventDay: s.lastEventDay,
            laterDayReviews: s.laterDayReviews,
            lastGrade: g,
          })
          .where(eq(point.id, p.id))
          .run()
      } else if (g && p.dueDay && p.intervalDays !== null && p.ease !== null) {
        const next = applyReview(
          {
            lessonDay: p.lessonDay ?? day,
            dueDay: p.dueDay,
            intervalDays: p.intervalDays,
            ease: p.ease,
            lastEventDay: p.lastEventDay ?? day,
            laterDayReviews: p.laterDayReviews,
            lastGrade: p.lastGrade,
            versionCursor: 0,
          },
          g,
          day
        )
        t.update(point)
          .set({
            lessonDay: next.lessonDay,
            dueDay: next.dueDay,
            intervalDays: next.intervalDays,
            ease: next.ease,
            lastEventDay: next.lastEventDay,
            laterDayReviews: next.laterDayReviews,
            lastGrade: next.lastGrade,
          })
          .where(eq(point.id, p.id))
          .run()
      }
    }
    for (const kind of ["learner", "notes"] as const) {
      const row = t
        .select()
        .from(tutorMemory)
        .where(eq(tutorMemory.kind, kind))
        .get()
      const now = applyMemoryUpdate(
        {
          text: row?.text ?? "",
          tutorLines: row ? (JSON.parse(row.tutorLines) as string[]) : [],
        },
        checked.memory[kind]
      )
      const lines = JSON.stringify(now.tutorLines)
      if (row && now.text === row.text && lines === row.tutorLines) continue
      t.insert(tutorMemory)
        .values({ kind, text: now.text, tutorLines: lines, updatedAt: at })
        .onConflictDoUpdate({
          target: tutorMemory.kind,
          set: { text: now.text, tutorLines: lines, updatedAt: at },
        })
        .run()
    }
    t.update(lesson)
      .set({
        note: JSON.stringify(checked.note),
        noteSavedAt: at,
        afterFailure: null,
        afterRunningAt: null,
      })
      .where(eq(lesson.id, lessonId))
      .run()
    return true
  })
}
