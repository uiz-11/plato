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

import { readRequestBuilds, readRequests } from "@/lib/dal/load"
import { requestStatus } from "@/lib/engine/status"

import { openDb, type Db } from "./client"
import { applyPendingRestore, backupDb, stageRestore } from "./files"
import { migrate, migrationsFolder } from "./migrate"

// Migration 0011 on a v1.4 database (v1.5 T001; plan: Retire the operator
// build): operator builds and their child rows go, the reservation column and
// its two triggers go, and everything else stays as it was.

const LEARNER_TABLES = [
  "lesson_progress",
  "guess_answer",
  "attempt",
  "concept_schedule",
  "answer_note",
  "draft",
  "session",
]
const BUILD_CHILDREN = [
  "build_stage",
  "build_step",
  "build_activity",
  "build_notice",
]
const TRIGGERS = [
  "build_app_needs_unreserved_request",
  "course_request_reserve_needs_no_app_build",
]

let dir: string
let path: string
let db: Db
/** The migrations folder as v1.4 shipped it: up to 0010. */
let v14: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-v15-"))
  v14 = join(dir, "v14")
  cpSync(migrationsFolder, v14, { recursive: true })
  const journalFile = join(v14, "meta", "_journal.json")
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as {
    entries: { idx: number }[]
  }
  journal.entries = journal.entries.filter((e) => e.idx <= 10)
  writeFileSync(journalFile, JSON.stringify(journal))
  path = join(dir, "plato.db")
  db = openDb(path)
  migrate(db, v14)
  seed()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const run = (d: Db, q: string, ...v: unknown[]) =>
  d.$client.prepare(q).run(...v)

/**
 * Two app-built courses with progress, one operator build *Building*, one
 * operator build *Done* whose course is in neither of the app's roots, and
 * one request the operator reserved with no build.
 */
function seed() {
  const ins = (q: string, ...v: unknown[]) => run(db, q, ...v)
  ins(
    `INSERT INTO course_request (id, text, created_at, operator_reserved_at) VALUES
      ('r-tides', 'Tides for sailors', 1, NULL),
      ('r-ferns', 'How ferns spread', 2, NULL),
      ('r-held', 'Glaciers of the Andes', 3, 50),
      ('r-op-building', 'Salt marshes', 4, NULL),
      ('r-op-done', 'Lighthouse lenses', 5, NULL)`
  )
  const build = (
    id: string,
    seq: number,
    request: string,
    origin: string,
    state: string,
    courseId: string | null
  ) =>
    ins(
      `INSERT INTO build (id, seq, request_id, origin, state, stage, course_id,
         queue_order, target_kind, created_at, finished_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'outline', 1, ?, 1)`,
      id,
      seq,
      request,
      origin,
      state,
      state === "done" ? "publish" : "research",
      courseId,
      state === "done" ? null : seq,
      state === "done" ? 9 : null
    )
  build("b-tides", 1, "r-tides", "app", "done", "tides-a1b2")
  build("b-ferns", 2, "r-ferns", "app", "done", "ferns-c3d4")
  build("b-op-building", 3, "r-op-building", "operator", "building", null)
  build("b-op-done", 4, "r-op-done", "operator", "done", "lenses-e5f6")
  for (const id of ["b-tides", "b-ferns", "b-op-building", "b-op-done"]) {
    ins(
      "INSERT INTO build_stage (build_id, stage, status, attempts, updated_at) VALUES (?, 'key_questions', 'passed', 1, 1)",
      id
    )
    ins(
      `INSERT INTO build_step (build_id, seq, stage, attempt, kind, name, status, started_at, committed_at)
       VALUES (?, 1, 'key_questions', 1, 'model', 'kq', 'committed', 1, 2)`,
      id
    )
    ins(
      "INSERT INTO build_activity (build_id, at, kind, message) VALUES (?, 1, 'step', 'm')",
      id
    )
    ins(
      "INSERT INTO build_notice (build_id, kind, created_at) VALUES (?, 'done', 1)",
      id
    )
  }
  for (const c of ["tides-a1b2", "ferns-c3d4"]) {
    const s = `s-${c}`
    ins(
      `INSERT INTO session (id, kind, minutes, course_id, from_course_id, position, started_at, ended_at)
       VALUES (?, 'standard', 15, ?, ?, '{"unit":"end"}', 10, 20)`,
      s,
      c,
      c
    )
    ins(
      `INSERT INTO lesson_progress (course_id, lesson_id, position, last_session_id, completed_at, completed_day, updated_at)
       VALUES (?, 'l1', '{"step":"done"}', ?, 20, '2026-12-01', 20)`,
      c,
      s
    )
    ins(
      "INSERT INTO guess_answer (course_id, lesson_id, guess_id, option_id, answered_at) VALUES (?, 'l1', 'g1', 'o1', 12)",
      c
    )
    ins(
      `INSERT INTO attempt (id, session_id, context, course_id, concept_id, grade, day, answered_at)
       VALUES (?, ?, 'review', ?, 'k1', 'remembered', '2026-12-01', 15)`,
      `a-${c}`,
      s,
      c
    )
    ins(
      `INSERT INTO concept_schedule (course_id, concept_id, lesson_day, due_day, interval_days, ease, last_event_day)
       VALUES (?, 'k1', '2026-12-01', '2026-12-04', 3, 2.5, '2026-12-01')`,
      c
    )
    ins(
      `INSERT INTO answer_note (id, course_id, key_question_id, text, created_at, updated_at)
       VALUES (?, ?, 'q1', 'Moon and sun', 16, 16)`,
      `n-${c}`,
      c
    )
    ins(
      "INSERT INTO draft (key, text, updated_at) VALUES (?, 'half a thought', 17)",
      `recall:${c}:l1`
    )
  }
}

const all = (d: Db, table: string) =>
  d.$client.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()

const learnerSnapshot = (d: Db) =>
  Object.fromEntries(LEARNER_TABLES.map((t) => [t, all(d, t)]))

/** What 0011 must keep: every row not of an operator build. */
function kept(d: Db) {
  const app = (rows: unknown[]) =>
    (rows as { build_id: string }[]).filter(
      (r) => !r.build_id.startsWith("b-op-")
    )
  return {
    build: (all(d, "build") as { origin: string }[]).filter(
      (b) => b.origin !== "operator"
    ),
    ...Object.fromEntries(BUILD_CHILDREN.map((t) => [t, app(all(d, t))])),
    requests: d.$client
      .prepare("SELECT id, text, created_at FROM course_request ORDER BY id")
      .all(),
  }
}

const triggers = (d: Db) =>
  (
    d.$client
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .all() as { name: string }[]
  ).map((t) => t.name)

const requestColumns = (d: Db) =>
  (d.$client.pragma("table_info(course_request)") as { name: string }[]).map(
    (c) => c.name
  )

/** The checks of the first Verify bullet, on a database after 0011. */
function expectRetired(d: Db, before: { learner: unknown; kept: unknown }) {
  expect(
    d.$client
      .prepare("SELECT count(*) AS n FROM build WHERE origin = 'operator'")
      .get()
  ).toEqual({ n: 0 })
  for (const t of BUILD_CHILDREN)
    expect(
      d.$client
        .prepare(
          `SELECT count(*) AS n FROM ${t} WHERE build_id IN ('b-op-building', 'b-op-done')`
        )
        .get(),
      t
    ).toEqual({ n: 0 })
  expect(requestColumns(d)).toEqual(["id", "text", "created_at"])
  for (const name of TRIGGERS) expect(triggers(d)).not.toContain(name)
  // Every other trigger stays.
  expect(triggers(d)).toEqual(
    expect.arrayContaining([
      "build_ended_stays_ended",
      "build_progress_never_decreases",
      "build_notice_on_change",
    ])
  )
  expect(learnerSnapshot(d)).toEqual(before.learner)
  expect(kept(d)).toEqual(before.kept)
  expect(d.$client.pragma("integrity_check", { simple: true })).toBe("ok")
  expect(d.$client.pragma("foreign_key_check")).toEqual([])

  // Nothing in either root publishes them, so each is Not started.
  const builds = readRequestBuilds(d)
  const status = Object.fromEntries(
    readRequests(d).map((r) => [r.id, requestStatus(r, [], builds)])
  )
  for (const id of ["r-held", "r-op-building", "r-op-done"])
    expect(status[id], id).toEqual({ status: "not_started" })
}

it("deletes operator builds, drops the reservation and its triggers, and keeps the learner's data", () => {
  // The v1.4 database has what 0011 removes, so the checks cannot pass on it.
  expect(requestColumns(db)).toContain("operator_reserved_at")
  for (const name of TRIGGERS) expect(triggers(db)).toContain(name)
  expect(all(db, "build")).toHaveLength(4)
  const before = { learner: learnerSnapshot(db), kept: kept(db) }
  expect(before.learner.attempt).toHaveLength(2)

  migrate(db)

  expectRetired(db, before)
  // An app build of the request the operator held can now be queued.
  run(
    db,
    `INSERT INTO build (id, seq, request_id, origin, queue_order, target_kind, created_at, updated_at)
     VALUES ('b-new', 5, 'r-held', 'app', 5, 'outline', 1, 1)`
  )
})

it("restores a v1.4 backup through 0011 with the same result", () => {
  const before = { learner: learnerSnapshot(db), kept: kept(db) }
  const backup = join(dir, "v14-backup.db")
  backupDb(path, backup)
  // The live database is already on this version.
  const live = join(dir, "live.db")
  const current = openDb(live)
  migrate(current)
  current.$client.close()

  stageRestore(backup, live, migrationsFolder)
  expect(applyPendingRestore(live, { migrationsFolder })?.status).toBe(
    "restored"
  )
  const restored = openDb(live)
  try {
    migrate(restored) // what the next start does
    expectRetired(restored, before)
  } finally {
    restored.$client.close()
  }
})
