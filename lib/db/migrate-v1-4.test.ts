import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { migrate as applyMigrations } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, expect, it } from "vitest"

import { openDb, type Db } from "./client"
import { applyPendingRestore, stageRestore } from "./files"
import { migrate, migrationsFolder, widenPauseReasonCheck } from "./migrate"

// Migration 0010 on a v1.3 database (v1.4 T004; plan: Pause; D17): the `learner`
// pause reason and the pause request arrive without the rebuild of `build`
// that would delete its children (v1.2 D14), and a second connection sees it.

const BUILD_TABLES = [
  "build",
  "build_stage",
  "build_step",
  "build_activity",
  "build_notice",
]

let dir: string
let path: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-v14-"))
  // The migrations folder as v1.3 shipped it: up to 0009.
  const v13 = join(dir, "migrations")
  cpSync(migrationsFolder, v13, { recursive: true })
  const journalFile = join(v13, "meta", "_journal.json")
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as {
    entries: { idx: number }[]
  }
  journal.entries = journal.entries.filter((e) => e.idx <= 9)
  writeFileSync(journalFile, JSON.stringify(journal))
  path = join(dir, "plato.db")
  db = openDb(path)
  applyMigrations(db, { migrationsFolder: v13 })
  seed()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Outline and lesson builds in several states, each with a stage, a step and an activity line. */
function seed() {
  const run = (q: string, ...v: unknown[]) => db.$client.prepare(q).run(...v)
  run(
    "INSERT INTO course_request (id, text, created_at) VALUES ('r1', 'x', 1), ('r2', 'y', 1), ('r3', 'z', 1)"
  )
  const ins = `INSERT INTO build (id, seq, request_id, origin, state, stage, pause_reason,
      not_built_reason, finished_at, target_kind, created_at, updated_at)
    VALUES (?, ?, ?, 'app', ?, ?, ?, ?, ?, 'outline', 1, 1)`
  run(ins, "b1", 1, "r1", "paused", "research", "usage_limit", null, null)
  run(ins, "b2", 2, "r2", "queued", "key_questions", null, null, null)
  run(ins, "b3", 3, "r3", "not_built", "research", null, "Bad", 5)
  run(
    `INSERT INTO build (id, seq, request_id, origin, state, stage, target_kind, target_id, created_at, updated_at)
     VALUES ('b4', 4, 'r1', 'app', 'queued', 'write', 'lesson', 'l1', 1, 1)`
  )
  for (const id of ["b1", "b2", "b3", "b4"]) {
    run(
      "INSERT INTO build_stage (build_id, stage, status, attempts, updated_at) VALUES (?, 'key_questions', 'passed', 1, 1)",
      id
    )
    run(
      `INSERT INTO build_step (build_id, seq, stage, attempt, kind, name, status, started_at, committed_at)
       VALUES (?, 1, 'key_questions', 1, 'model', 'kq', 'committed', 1, 2)`,
      id
    )
    run(
      "INSERT INTO build_activity (build_id, at, kind, message) VALUES (?, 1, 'step', 'm')",
      id
    )
  }
  // Fires the notice trigger: one notice row.
  run(
    "UPDATE build SET state = 'paused', pause_reason = 'interrupted' WHERE id = 'b2'"
  )
}

const counts = (d: Database.Database) =>
  Object.fromEntries(
    BUILD_TABLES.map((t) => [
      t,
      (d.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n,
    ])
  )
const objects = (d: Database.Database) =>
  (
    d
      .prepare(
        "SELECT type, name FROM sqlite_master WHERE type IN ('index', 'trigger') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
      )
      .all() as { type: string; name: string }[]
  ).map((o) => `${o.type}:${o.name}`)
const notices = (d: Database.Database) =>
  (d.prepare("SELECT count(*) AS n FROM build_notice").get() as { n: number }).n

it("keeps every build and child row, trigger and index, and passes the integrity checks", () => {
  const rows = counts(db.$client)
  const before = objects(db.$client)
  expect(rows).toEqual({
    build: 4,
    build_stage: 4,
    build_step: 4,
    build_activity: 4,
    build_notice: 1,
  })
  migrate(db)
  expect(counts(db.$client)).toEqual(rows)
  // The unique index on the queue order is new; every other index and trigger stays.
  expect(objects(db.$client)).toEqual(
    [...before, "index:build_queue_order"].sort()
  )
  expect(db.$client.pragma("integrity_check", { simple: true })).toBe("ok")
  expect(db.$client.pragma("foreign_key_check")).toEqual([])
  expect(
    db.$client.pragma("table_info(build)") as { name: string }[]
  ).toContainEqual(expect.objectContaining({ name: "pause_requested_at" }))
})

it("numbers every build that can still run by `seq` and leaves an ended one null", () => {
  migrate(db)
  const order = db.$client
    .prepare("SELECT id, seq, queue_order AS qo FROM build ORDER BY seq")
    .all()
  expect(order).toEqual([
    { id: "b1", seq: 1, qo: 1 }, // paused
    { id: "b2", seq: 2, qo: 2 }, // paused by the seeded interruption
    { id: "b3", seq: 3, qo: null }, // not built: ended before v1.4
    { id: "b4", seq: 4, qo: 4 }, // a queued lesson build
  ])
  expect(() =>
    db.$client.prepare("UPDATE build SET queue_order = 1 WHERE id = 'b2'").run()
  ).toThrow(/UNIQUE/)
})

it("accepts the learner reason, refuses an unknown one, and raises a notice only for the old reasons", () => {
  migrate(db)
  const d = db.$client
  const n = notices(d)
  d.prepare("UPDATE build SET pause_reason = 'learner' WHERE id = 'b1'").run()
  expect(notices(d)).toBe(n) // the learner's own pause leaves no notice
  d.prepare(
    "UPDATE build SET pause_reason = 'usage_limit' WHERE id = 'b1'"
  ).run()
  expect(notices(d)).toBe(n + 1) // another reason still does
  expect(() =>
    d.prepare("UPDATE build SET pause_reason = 'bogus' WHERE id = 'b1'").run()
  ).toThrow(/build_pause_reason/)
})

it("is seen by a connection that already read the table, and by a new one", () => {
  // The migrator's own SQL first, so the other connection caches the table as
  // it is just before the in-place edit; only the new schema version makes it
  // read the edited definition.
  applyMigrations(db, { migrationsFolder })
  const early = new Database(path)
  early.pragma("foreign_keys = ON")
  early.prepare("SELECT count(*) FROM build").get()
  expect(widenPauseReasonCheck(db)).toBe(true)
  early
    .prepare("UPDATE build SET pause_reason = 'learner' WHERE id = 'b1'")
    .run()
  expect(
    (
      early.prepare("SELECT pause_reason FROM build WHERE id = 'b1'").get() as {
        pause_reason: string
      }
    ).pause_reason
  ).toBe("learner")
  early.close()
  const fresh = new Database(path)
  expect(
    (
      fresh
        .prepare("SELECT sql FROM sqlite_master WHERE name = 'build'")
        .get() as { sql: string }
    ).sql
  ).toContain("'learner'")
  fresh.close()
})

it("changes the table once and then does nothing", () => {
  migrate(db)
  const version = db.$client.pragma("schema_version", { simple: true })
  expect(widenPauseReasonCheck(db)).toBe(false)
  expect(db.$client.pragma("schema_version", { simple: true })).toBe(version)
  expect(counts(db.$client).build).toBe(4)
})

it("leaves unsafe mode off afterwards", () => {
  migrate(db)
  expect(() =>
    db.$client.exec("UPDATE sqlite_master SET sql = sql WHERE 0")
  ).toThrow(/may not be modified/)
})

it("restores a v1.3 backup through the same migration and keeps its builds", () => {
  const rows = counts(db.$client)
  db.$client.pragma("wal_checkpoint(TRUNCATE)")
  const backup = join(dir, "v13-backup.db")
  copyFileSync(path, backup)
  const live = join(dir, "live.db")
  const current = openDb(live)
  migrate(current)
  current.$client.close()

  stageRestore(backup, live, migrationsFolder)
  const result = applyPendingRestore(live, { migrationsFolder })
  expect(result?.status).toBe("restored")
  const restored = openDb(live)
  try {
    migrate(restored) // what the next start does
    expect(counts(restored.$client)).toEqual(rows)
    restored.$client
      .prepare("UPDATE build SET pause_reason = 'learner' WHERE id = 'b1'")
      .run()
    expect(restored.$client.pragma("integrity_check", { simple: true })).toBe(
      "ok"
    )
  } finally {
    restored.$client.close()
  }
})
