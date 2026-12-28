import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, expect, it } from "vitest"

import { openDb, type Db } from "./client"
import { migrate, migrationsFolder } from "./migrate"

// Migration 0012 on a v1.6 database (v2 T001): the new tables are added, and
// every row of every older table stays as it was (plan: Upgrade, Migrations).

const V2_TABLES = [
  "subject",
  "point",
  "lesson",
  "turn",
  "entry",
  "source",
  "tutor_memory",
]

let dir: string
let db: Db
let v16: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-v2-"))
  v16 = join(dir, "v16")
  cpSync(migrationsFolder, v16, { recursive: true })
  const journalFile = join(v16, "meta", "_journal.json")
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as {
    entries: { idx: number }[]
  }
  journal.entries = journal.entries.filter((e) => e.idx <= 11)
  writeFileSync(journalFile, JSON.stringify(journal))
  db = openDb(join(dir, "plato.db"))
  migrate(db, v16)
  seed()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const ins = (q: string, ...v: unknown[]) => db.$client.prepare(q).run(...v)

function seed() {
  ins(
    "INSERT INTO course_request (id, text, created_at) VALUES ('r1', 'Tides', 1), ('r2', 'Ferns', 2)"
  )
  for (const [i, c] of ["tides-a1b2", "ferns-c3d4"].entries()) {
    ins(
      `INSERT INTO build (id, seq, request_id, origin, state, stage, course_id,
         queue_order, target_kind, created_at, finished_at, updated_at)
       VALUES (?, ?, ?, 'app', 'done', 'publish', ?, NULL, 'outline', 1, 9, 1)`,
      `b${i}`,
      i + 1,
      `r${i + 1}`,
      c
    )
    ins(
      "INSERT INTO build_stage (build_id, stage, status, attempts, updated_at) VALUES (?, 'key_questions', 'passed', 1, 1)",
      `b${i}`
    )
    ins(
      `INSERT INTO session (id, kind, minutes, course_id, from_course_id, position, started_at, ended_at)
       VALUES (?, 'standard', 15, ?, ?, '{"unit":"end"}', 10, 20)`,
      `s${i}`,
      c,
      c
    )
    ins(
      `INSERT INTO concept_schedule (course_id, concept_id, lesson_day, due_day, interval_days, ease, last_event_day)
       VALUES (?, 'k1', '2026-12-01', '2026-12-04', 3, 2.5, '2026-12-01')`,
      c
    )
    ins(
      "INSERT INTO draft (key, text, updated_at) VALUES (?, 'half a thought', 17)",
      `recall:${c}:l1`
    )
  }
  ins("UPDATE settings SET session_minutes = 20, hide_timer = 1")
}

const tables = (d: Db) =>
  d.$client
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name"
    )
    .pluck()
    .all() as string[]

const snapshot = (d: Db) =>
  Object.fromEntries(
    tables(d).map((t) => [
      t,
      d.$client.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all(),
    ])
  )

it("keeps every row of every older table and adds the v2 tables", () => {
  const before = snapshot(db)
  const older = Object.keys(before)
  // The seed has rows in the tables that matter, so equal snapshots mean something.
  expect(before.course_request).toHaveLength(2)
  expect(before.build).toHaveLength(2)
  expect(before.concept_schedule).toHaveLength(2)
  expect(before.settings).toHaveLength(1)
  for (const t of V2_TABLES) expect(older).not.toContain(t)

  migrate(db)

  const after = snapshot(db)
  // v2.1 T001 adds `settings.language`, English for every row (D7).
  const expected: Record<string, unknown> = {
    ...before,
    settings: (before.settings as Record<string, unknown>[]).map((r) => ({
      ...r,
      language: "en",
    })),
  }
  for (const t of older) expect(after[t], t).toEqual(expected[t])
  for (const t of V2_TABLES) expect(Object.keys(after)).toContain(t)
  // Only Reviews, which v3.3 makes (D1).
  expect(after.subject).toMatchObject([{ id: "reviews" }])
  expect(db.$client.pragma("foreign_key_check")).toEqual([])
  expect(db.$client.pragma("integrity_check", { simple: true })).toBe("ok")
})

it("seeds the two empty memory rows, once", () => {
  migrate(db)
  migrate(db)
  expect(
    db.$client
      .prepare("SELECT kind, text, tutor_lines FROM tutor_memory ORDER BY kind")
      .all()
  ).toEqual([
    { kind: "learner", text: "", tutor_lines: "[]" },
    { kind: "notes", text: "", tutor_lines: "[]" },
  ])
})

it("allows one lesson per subject that has not ended, and one running call per lesson", () => {
  migrate(db)
  ins("INSERT INTO subject (id, created_at, last_worked_at) VALUES ('s', 1, 1)")
  const lesson = (id: string, n: number, ended: number | null) =>
    ins(
      "INSERT INTO lesson (id, subject_id, number, ended_at, created_at) VALUES (?, 's', ?, ?, 1)",
      id,
      n,
      ended
    )
  lesson("l1", 1, 5)
  lesson("l2", 2, null)
  expect(() => lesson("l3", 3, null)).toThrow(/UNIQUE/)
  const turn = (id: string, seq: number, state: string) =>
    ins(
      "INSERT INTO turn (id, lesson_id, seq, state, started_at) VALUES (?, 'l2', ?, ?, 1)",
      id,
      seq,
      state
    )
  turn("t1", 1, "failed")
  turn("t2", 2, "running")
  expect(() => turn("t3", 3, "running")).toThrow(/UNIQUE/)
})
