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

// A database from a newer migrations folder is refused at start-up (tasks
// T003, spec FR-013).

let dir: string
let newer: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-migrate-"))
  // This build's migrations plus one a newer build added.
  newer = join(dir, "migrations")
  cpSync(migrationsFolder, newer, { recursive: true })
  writeFileSync(
    join(newer, "9000_newer.sql"),
    "CREATE TABLE `newer_table` (`id` integer PRIMARY KEY);"
  )
  const journalFile = join(newer, "meta", "_journal.json")
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as {
    entries: { idx: number; when: number }[]
  }
  const last = journal.entries.at(-1)!
  journal.entries.push({
    ...last,
    idx: last.idx + 1,
    when: last.when + 1000,
    tag: "9000_newer",
  } as (typeof journal.entries)[number])
  writeFileSync(journalFile, JSON.stringify(journal))
  db = openDb(join(dir, "plato.db"))
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const appliedCount = () =>
  db.$client.prepare("SELECT count(*) FROM __drizzle_migrations").pluck().get()

it("refuses a database migrated by a newer build", () => {
  applyMigrations(db, { migrationsFolder: newer })
  const before = appliedCount()
  expect(() => migrate(db)).toThrow(/newer version of Plato/)
  // Drizzle alone would have started on it.
  expect(() => applyMigrations(db, { migrationsFolder })).not.toThrow()
  expect(appliedCount()).toBe(before)
})

it("migrates a new database and one this build migrated", () => {
  expect(() => migrate(db)).not.toThrow()
  expect(() => migrate(db)).not.toThrow()
})

it("brings an older database up to date", () => {
  // The newer folder's build starts on a database this build migrated.
  migrate(db)
  expect(() => migrate(db, newer)).not.toThrow()
  expect(
    db.$client
      .prepare("SELECT 1 FROM sqlite_master WHERE name = 'newer_table'")
      .get()
  ).toBeTruthy()
})
