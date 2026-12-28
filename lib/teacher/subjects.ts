// What the Subjects page lists (v3 T008; wireframes B; D106, D107).

import { and, asc, desc, eq, isNotNull, ne } from "drizzle-orm"
import type { Nodes, Root } from "mdast"
import remarkMath from "remark-math"
import remarkParse from "remark-parse"
import { unified } from "unified"

import { entryKind } from "@/lib/chat/options"
import { REVIEWS } from "@/lib/chat/reviews"
import type { Db } from "@/lib/db/client"
import { entry, lesson, subject } from "@/lib/db/schema"
import { remarkTables } from "@/lib/words/remark-tables"

/** The row is one line, cut by the page: no more of a long message is sent. */
export const MAX_LINE = 200

export type LastLine =
  | { by: "learner" | "teacher"; text: string }
  /** Pictures sent without words. */
  | { by: "learner"; kind: "picture" }
  /** A message with no words: what its last piece is. */
  | { by: "teacher"; kind: "diagram" | "formula" | "code" | "table" }

export interface SubjectRow {
  id: string
  /** Where the row leads: `/chat/[id]`. */
  chatId: string
  name: string | null
  /** The newest message's time, or when the subject was made. */
  at: number
  last: LastLine | null
}

// The chat's own syntax (`prose.tsx`): a single $ is a dollar sign, and a
// table is read as one.
const parser = unified()
  .use(remarkParse)
  .use(remarkMath, { singleDollarTextMath: false })
  .use(remarkTables)

/**
 * The words of a node. A whole block of code or of formula has none, and nor
 * has a table: its cells in one line do not read as a sentence.
 */
function wordsIn(node: Nodes): string {
  switch (node.type) {
    case "code":
    case "math":
    case "table":
    case "definition":
    case "break":
      return " "
    case "image":
    case "imageReference":
      return node.alt ?? ""
    case "text":
    case "inlineCode":
    case "inlineMath":
    case "html":
      return node.value
    default: {
      if (!("children" in node)) return ""
      // The runs of a paragraph join as they are; blocks are set apart.
      const apart = ["root", "blockquote", "list", "listItem"]
      return (node.children as Nodes[])
        .map(wordsIn)
        .join(apart.includes(node.type) ? " " : "")
    }
  }
}

const oneLine = (words: string) => {
  const line = words.replace(/\s+/g, " ").trim()
  return [...line].slice(0, MAX_LINE).join("")
}

/** The kind of the last block that is not words, anywhere in the tree. */
function lastBlock(node: Nodes): "code" | "formula" | "table" | null {
  if (node.type === "code") return "code"
  if (node.type === "math") return "formula"
  if (node.type === "table") return "table"
  if (!("children" in node)) return null
  for (const child of [...(node.children as Nodes[])].reverse()) {
    const kind = lastBlock(child)
    if (kind) return kind
  }
  return null
}

type Entry = typeof entry.$inferSelect

const textOf = (row: Entry) =>
  (JSON.parse(row.body) as { text?: string }).text ?? ""

/** `pieces` are one answer's, newest first. */
function answerLine(pieces: Entry[]): LastLine | null {
  for (const piece of pieces) {
    if (piece.kind !== "text" && piece.kind !== "question") continue
    const text = oneLine(wordsIn(parser.parse(textOf(piece)) as Root))
    if (text) return { by: "teacher", text }
  }
  const last = pieces[0]
  if (last.kind === "diagram") return { by: "teacher", kind: "diagram" }
  const kind = lastBlock(parser.parse(textOf(last)) as Root)
  return kind ? { by: "teacher", kind } : null
}

function lastLine(db: Db, newest: Entry): LastLine | null {
  // The learner's words are never read as Markdown: `Vec<T>` stays.
  if (newest.who === "learner") {
    const text = oneLine(textOf(newest))
    // A message with no words is taken only when it has a picture.
    return text ? { by: "learner", text } : { by: "learner", kind: "picture" }
  }
  const answer = db
    .select()
    .from(entry)
    .where(
      and(eq(entry.lessonId, newest.lessonId), eq(entry.turnId, newest.turnId!))
    )
    .orderBy(desc(entry.id))
    .all()
  // The list's last line passes over options (v3.2 D7).
  return answerLine(
    answer.filter((e) => e.who !== "learner" && entryKind(e) !== "options")
  )
}

/** Every subject with a chat but Reviews, the one with the latest message first. */
export function listSubjects(db: Db): SubjectRow[] {
  const chats = db
    .select({
      id: subject.id,
      name: subject.name,
      createdAt: subject.createdAt,
      chatId: lesson.id,
    })
    .from(subject)
    .innerJoin(lesson, eq(lesson.subjectId, subject.id))
    .where(and(isNotNull(lesson.sessionId), ne(subject.id, REVIEWS)))
    .orderBy(asc(subject.createdAt), asc(subject.id))
    .all()
  return chats
    .map(({ createdAt, ...chat }) => {
      const newest = db
        .select()
        .from(entry)
        .where(eq(entry.lessonId, chat.chatId))
        .orderBy(desc(entry.id))
        .limit(1)
        .get()
      return {
        ...chat,
        at: newest?.createdAt ?? createdAt,
        last: newest ? lastLine(db, newest) : null,
      }
    })
    .sort((a, b) => b.at - a.at)
}
