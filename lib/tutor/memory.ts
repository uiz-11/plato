// The two memory texts: which lines are the tutor's, and how its update is
// applied (v2 plan: After the lesson; decisions D100–D102). Pure functions of
// the text and the list of the tutor's lines, so T009's Settings and the note
// share them.

import { countChars } from "./pieces"

/** The room of one text, counted as in Settings (code points, line breaks included). */
export const MEMORY_LIMIT = 2000
/** The longest line the tutor may write (D101). */
export const LINE_LIMIT = 400

export interface MemoryUpdate {
  add: string[]
  replace: { old: string; new: string }[]
}

export interface Memory {
  text: string
  /** The lines the tutor wrote, oldest first; a line may come twice (D100). */
  tutorLines: string[]
}

/** A line as the tutor may write it: one line, no more than 400 characters (D101). */
export function cleanLine(line: string): string {
  const one = line.replace(/\s*[\r\n]+\s*/g, " ").trim()
  return [...one].slice(0, LINE_LIMIT).join("").trim()
}

/** Which lines of `text` are the tutor's: the first ones equal to a line of the list (D100). */
function tutorFlags(lines: string[], tutorLines: string[]): boolean[] {
  const left = new Map<string, number>()
  for (const l of tutorLines) left.set(l, (left.get(l) ?? 0) + 1)
  return lines.map((l) => {
    const n = left.get(l) ?? 0
    if (l.trim() === "" || n === 0) return false
    left.set(l, n - 1)
    return true
  })
}

/**
 * The list after the learner saved `text` in Settings: the tutor's lines that
 * are still in it, as they were. A line they changed is theirs from then on
 * (D100).
 */
export function tutorLinesAfterSave(
  text: string,
  tutorLines: string[]
): string[] {
  const lines = text.split("\n")
  const present = new Map<string, number>()
  for (const l of lines) present.set(l, (present.get(l) ?? 0) + 1)
  const kept: string[] = []
  for (const l of tutorLines) {
    const n = present.get(l) ?? 0
    if (l.trim() === "" || n === 0) continue
    present.set(l, n - 1)
    kept.push(l)
  }
  return kept
}

/** How many characters are free in `text` (D102). */
export function roomOf(text: string): number {
  return Math.max(0, MEMORY_LIMIT - countChars(text))
}

/**
 * Applies the tutor's update to the text as it is now (D101, D102): the
 * replacements first, then the additions at the end. A replacement whose old
 * line is not a tutor line of the text is skipped, with its new line. When the
 * text would pass 2,000 characters, the tutor's oldest lines go first, and the
 * learner's never; a line that does not fit even then is dropped whole.
 */
export function applyMemoryUpdate(
  memory: Memory,
  update: MemoryUpdate
): Memory {
  const lines = memory.text === "" ? [] : memory.text.split("\n")
  const flags = tutorFlags(lines, memory.tutorLines)
  // The list is kept in the order the lines were written; a line is a record
  // of the text, so both are kept in step.
  type Row = { text: string; tutor: boolean; age: number }
  const rows: Row[] = lines.map((text, i) => ({
    text,
    tutor: flags[i],
    age: 0,
  }))
  // The ages of the tutor's lines follow the list: the first row equal to an
  // item of it takes that item's place.
  const places = new Map<string, number[]>()
  memory.tutorLines.forEach((l, i) => {
    places.set(l, [...(places.get(l) ?? []), i + 1])
  })
  for (const r of rows) if (r.tutor) r.age = places.get(r.text)!.shift()!
  const order = memory.tutorLines
  let age = order.length
  const length = () => countChars(rows.map((r) => r.text).join("\n"))
  const fit = (extra: number, keep: Row[]): boolean => {
    // Whether `extra` more characters fit once older tutor lines are dropped.
    const removable = rows
      .filter((r) => r.tutor && !keep.includes(r))
      .reduce((n, r) => n + countChars(r.text) + 1, 0)
    return length() + extra - removable <= MEMORY_LIMIT
  }
  const makeRoom = (extra: number, keep: Row[]) => {
    while (length() + extra > MEMORY_LIMIT) {
      const old = rows
        .filter((r) => r.tutor && !keep.includes(r))
        .sort((a, b) => a.age - b.age)[0]
      if (!old) return
      rows.splice(rows.indexOf(old), 1)
    }
  }
  for (const r of update.replace) {
    const oldLine = r.old
    const hit = rows.find((x) => x.tutor && x.text === oldLine)
    if (!hit) continue
    const next = cleanLine(r.new)
    if (next === "") {
      rows.splice(rows.indexOf(hit), 1)
      continue
    }
    const extra = countChars(next) - countChars(hit.text)
    if (extra > 0 && !fit(extra, [hit])) continue
    makeRoom(Math.max(0, extra), [hit])
    hit.text = next
    hit.age = ++age
  }
  for (const raw of update.add) {
    const next = cleanLine(raw)
    if (next === "" || rows.some((x) => x.text === next)) continue
    const extra = countChars(next) + (rows.length ? 1 : 0)
    if (!fit(extra, [])) continue
    makeRoom(extra, [])
    rows.push({ text: next, tutor: true, age: ++age })
  }
  const text = rows.map((r) => r.text).join("\n")
  // The list: the tutor's lines in the order they were written.
  const tutorLines = rows
    .filter((r) => r.tutor)
    .sort((a, b) => a.age - b.age)
    .map((r) => r.text)
  return { text, tutorLines }
}
