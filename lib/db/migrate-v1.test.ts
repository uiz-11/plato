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

import { requestStatus } from "@/lib/engine/status"
import { readRequestBuilds, readRequests } from "@/lib/dal/load"

import { openDb, type Db } from "./client"
import { migrate, migrationsFolder } from "./migrate"
import {
  attempt,
  chatgptConnection,
  courseRequest,
  session,
  settings,
} from "./schema"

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
  db.insert(attempt)
    .values({
      id: "a1",
      sessionId: "s1",
      context: "review",
      courseId: "leap-years",
      conceptId: "c1",
      exerciseId: "e1",
      correct: true,
      day: "2026-11-20",
      answeredAt: 1,
    })
    .run()

  migrate(db)

  expect(tables()).toEqual(
    expect.arrayContaining(["build", "build_step", "chatgpt_registration"])
  )
  expect(db.select().from(settings).get()?.sessionMinutes).toBe(20)
  expect(db.select().from(attempt).all()).toHaveLength(1)
  // A session from before the upgrade returns to Today (#28).
  expect(db.select().from(session).get()?.fromCourseId).toBe(null)
  expect(db.select().from(courseRequest).all()).toEqual([
    { id: "r1", text: "Tides", createdAt: 1, operatorReservedAt: null },
    { id: "r2", text: "Wi-Fi", createdAt: 2, operatorReservedAt: null },
    { id: "r3", text: "Leap years", createdAt: 3, operatorReservedAt: null },
  ])
  expect(db.select().from(chatgptConnection).get()?.activeRegistrationId).toBe(
    null
  )

  // v1 outcomes, from the manifests, keep their meaning; *Requested* is now
  // *Not started*.
  const published = [{ requestId: "r3" }]
  const notBuilt = [
    {
      requestId: "r2",
      reason: "Not a topic",
      decidedAt: "2026-11-24T00:00:00Z",
    },
  ]
  const builds = readRequestBuilds(db)
  expect(
    readRequests(db).map((r) => requestStatus(r, published, notBuilt, builds))
  ).toEqual([
    { status: "not_started", reservedByOperator: false },
    { status: "not_built", reason: "Not a topic" },
    { status: "published" },
  ])
})
