// What refers to a course or a request, in the database and the data folders
// (v1.4 T011 SC-003). Moved from `lib/courses/delete.test.ts` unchanged but
// for taking the database and folders as arguments, so the e2e journey runs
// the same sweep after its deletes (T013, D70).

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { sql } from "drizzle-orm"

import type { Db } from "@/lib/db/client"

/** Where a run keeps its data: the database and the built root. */
export interface SweepPlace {
  db: Db
  dbPath: string
  built: string
}

/**
 * Every table of the database, classified by how its rows can refer to a
 * course or request. A new table fails the test until it is classified here.
 */
export const TABLES: Record<string, "course" | "build" | "none"> = {
  course_request: "course",
  lesson_progress: "course",
  guess_answer: "course",
  attempt: "course",
  concept_schedule: "course",
  answer_note: "course",
  draft: "course",
  session: "course",
  build: "build",
  build_stage: "build",
  build_step: "build",
  build_activity: "build",
  build_notice: "build",
  // The days shown up are kept (FR-009); they name no course.
  shown_up_day: "none",
  settings: "none",
  chatgpt_registration: "none",
  chatgpt_connection: "none",
  __drizzle_migrations: "none",
  // v2's tables name no course (deleting a course leaves them as they were).
  subject: "none",
  point: "none",
  lesson: "none",
  turn: "none",
  entry: "none",
  source: "none",
  tutor_memory: "none",
}

export function tables(db: Db): string[] {
  return db
    .all<{ name: string }>(
      sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .map((t) => t.name)
}

/** Every row of every table, as JSON text, by table. */
export function rows(db: Db): Record<string, string[]> {
  const all: Record<string, string[]> = {}
  for (const t of tables(db))
    all[t] = db
      .all<Record<string, unknown>>(sql.raw(`SELECT * FROM "${t}"`))
      .map((r) => JSON.stringify(r))
      .sort()
  return all
}

/** Rows that mention any of `ids`, by table. */
export function rowsNaming(db: Db, ids: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [t, list] of Object.entries(rows(db))) {
    const hits = list.filter((r) => ids.some((id) => r.includes(id)))
    if (hits.length) out[t] = hits
  }
  return out
}

/** Every file under `dir`, with its contents, by relative path. */
export function files(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(e.parentPath, e.name)
    out[path.slice(dir.length + 1)] = e.isFile()
      ? readFileSync(path, "latin1")
      : ""
  }
  return out
}

/** Every file of the data folders: the database's, the built root, builds. */
export function dataFiles(place: SweepPlace): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dir of new Set([
    join(place.dbPath, ".."),
    join(place.built, ".."),
  ]))
    for (const [path, text] of Object.entries(files(dir)))
      // The database is searched by its rows.
      if (!/plato\.db(-wal|-shm)?$/.test(path)) out[join(dir, path)] = text
  return out
}

/** Paths, or files whose contents, name any of `ids`. */
export const filesNaming = (place: SweepPlace, ids: string[]) =>
  Object.entries(dataFiles(place))
    .filter(([path, text]) =>
      ids.some((id) => path.includes(id) || text.includes(id))
    )
    .map(([path]) => path)
