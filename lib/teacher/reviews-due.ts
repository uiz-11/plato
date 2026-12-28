// v3.3 FR-001: what is due for review, read from the teacher's files each time
// it is asked for and kept nowhere (D6 to D8). Plato never writes these files.

import { existsSync } from "node:fs"

import { and, desc, eq, isNotNull, ne } from "drizzle-orm"

import { REVIEWS } from "@/lib/chat/reviews"
import type { Db } from "@/lib/db/client"
import { lesson, review, subject } from "@/lib/db/schema"
import { learningDay } from "@/lib/engine/day"

import { readIfThere } from "./memory-files"

const HEADING = ["知识点", "上次日期", "结果", "间隔", "下次日期", "出自哪节"]

/** A line's cells: a `|` at its beginning and at its end is not one. */
const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim())

/** A date of the calendar written as `2027-01-08`. */
function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const at = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text)
}

/** Whether a review file's text has a row that is due on `day`. */
function isDue(file: string, day: string): boolean {
  // `trim` also takes the byte order mark and the `\r` of a Windows line.
  const lines = file.split("\n").filter((l) => l.trim() !== "")
  let rows = lines
  if (lines.length && cellsOf(lines[0]).join("|") === HEADING.join("|")) {
    rows = lines.slice(1)
    // Only right under the heading; further down it is a row.
    if (rows.length && /^[|\-: \t]+$/.test(rows[0].trim())) rows = rows.slice(1)
  }
  return rows.some((row) => {
    const cells = cellsOf(row)
    // A row that lacks a cell is not one to forget.
    if (cells.length < HEADING.length) return true
    const next = cells[4]
    return next !== "-" && (!isDate(next) || next <= day)
  })
}

/**
 * The subjects with a review due on `day`. `classroom` is null without a
 * teacher; a folder that is not there counts the same.
 */
export function reviewsDue(
  db: Db,
  classroom: string | null,
  day: string
): string[] {
  if (!classroom || !existsSync(classroom)) return []
  return db
    .select({ id: subject.id })
    .from(subject)
    .innerJoin(lesson, eq(lesson.subjectId, subject.id))
    .where(and(isNotNull(lesson.sessionId), ne(subject.id, REVIEWS)))
    .all()
    .map((s) => s.id)
    .filter((id) => {
      try {
        const file = readIfThere(classroom, `subjects/${id}/reviews.md`)
        return file !== null && isDue(file, day)
      } catch {
        // There and cannot be read: not to be forgotten.
        return true
      }
    })
}

/**
 * What **Reviews** says on Subjects. Whether **Start** shows is asked of
 * `reviewsDue`: after a review today, another can be due.
 */
export function reviewsWord(
  db: Db,
  classroom: string | null,
  day: string,
  zone: string
): "done" | "due" | "none" {
  const last = db
    .select({ at: review.beganAt })
    .from(review)
    .orderBy(desc(review.beganAt))
    .get()
  if (last && learningDay(last.at, zone) === day) return "done"
  return reviewsDue(db, classroom, day).length ? "due" : "none"
}
