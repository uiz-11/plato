import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { migrate as applyMigrations } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, expect, it } from "vitest"

import { openDb, type Db } from "./client"
import { migrate, migrationsFolder } from "./migrate"
import { chatgptConnection, settings } from "./schema"

// A v1 database upgrades in place (tasks T002, spec FR-009): its rows survive,
// the v1.1 tables arrive empty, and v1 outcomes keep their meaning.

/** The last migration v1 shipped. */
const V1_LAST = "0002_session_skip_undo"

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-v1-"))
  // The migrations folder as v1 shipped it.
  const v1 = join(dir, "migrations")
  cpSync(migrationsFolder, v1, { recursive: true })
  const journalFile = join(v1, "meta", "_journal.json")
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as {
    entries: { tag: string }[]
  }
  const last = journal.entries.findIndex((e) => e.tag === V1_LAST)
  expect(last).toBeGreaterThanOrEqual(0)
  journal.entries = journal.entries.slice(0, last + 1)
  writeFileSync(journalFile, JSON.stringify(journal))
  db = openDb(join(dir, "plato.db"))
  applyMigrations(db, { migrationsFolder: v1 })
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const tables = () =>
  db.$client
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'"
    )
    .pluck()
    .all()

it("upgrades a v1 database and keeps its rows", () => {
  expect(tables()).not.toContain("build")
  db.$client
    .prepare(
      "INSERT INTO course_request (id, text, created_at) VALUES ('r1', 'Tides', 1), ('r2', 'Wi-Fi', 2), ('r3', 'Leap years', 3)"
    )
    .run()
  db.$client.prepare("UPDATE settings SET session_minutes = 20").run()
  db.$client
    .prepare(
      "INSERT INTO session (id, kind, minutes, course_id, position, started_at, ended_at) VALUES ('s1', 'standard', 15, 'leap-years', '{}', 1, 2)"
    )
    .run()
  // The course tables left schema.ts in v2 (T012), so their rows are written
  // and read with SQL.
  db.$client
    .prepare(
      "INSERT INTO attempt (id, session_id, context, course_id, concept_id, exercise_id, correct, day, answered_at) VALUES ('a1', 's1', 'review', 'leap-years', 'c1', 'e1', 1, '2026-11-20', 1)"
    )
    .run()

  migrate(db)

  expect(tables()).toEqual(
    expect.arrayContaining(["build", "build_step", "chatgpt_registration"])
  )
  expect(db.select().from(settings).get()?.sessionMinutes).toBe(20)
  const rows = (q: string) => db.$client.prepare(q).all()
  expect(rows("SELECT id FROM attempt")).toHaveLength(1)
  // A session from before the upgrade returns to Today (#28).
  expect(rows("SELECT from_course_id AS fromCourseId FROM session")).toEqual([
    { fromCourseId: null },
  ])
  expect(
    rows("SELECT id, text, created_at AS createdAt FROM course_request")
  ).toEqual([
    { id: "r1", text: "Tides", createdAt: 1 },
    { id: "r2", text: "Wi-Fi", createdAt: 2 },
    { id: "r3", text: "Leap years", createdAt: 3 },
  ])
  expect(db.select().from(chatgptConnection).get()?.activeRegistrationId).toBe(
    null
  )
})
