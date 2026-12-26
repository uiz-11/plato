import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { format } from "node:util"

import Database from "better-sqlite3"
import { eq, inArray } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT, type TutorScript } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import { cleanAtStart, cleanUp, cleanUpPending } from "@/lib/db/clean"
import type { Db } from "@/lib/db/client"
import { DailyBackup } from "@/lib/db/daily-backup"
import { backupDb } from "@/lib/db/files"
import {
  entry,
  lesson,
  lookup,
  point,
  source,
  subject,
  turn,
  tutorMemory,
} from "@/lib/db/schema"
import { COURSE_TABLES } from "@/lib/upgrade/courses"
import { tick } from "@/test/old-look"
import { createTestDb } from "@/test/db"

import { say } from "../tutor/actions"
import { afterIdle, afterRunning, kickAfter } from "../tutor/after"
import { idle, type CallDeps } from "../tutor/call"
import { deleteHooks, setDeleteHooks, stopAt } from "../tutor/delete-hooks"
import { deleteSubject } from "./delete-subject"
import { onLessonChange } from "../tutor/events"
import { applyAfter, checkAfter } from "../tutor/note"
import { seedV2, type Seed } from "../tutor/seed"
import { subjectIds } from "../tutor/today"

// Deleting a subject on the server (v2.3 T001; plan: What goes, Leaving
// nothing in the file, Stopping the subject's work, Deleting; decisions D1 to
// D19). The scripted provider, pages of the test's own and a clock of its own.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection
let deps: CallDeps
let clock = 0
let fetched: string[] = []
let logs: string[] = []
const MIN = 60_000

// Planted values (D15): each holds a `"` and a Chinese character, so the JSON
// form differs from the written one; the six digits are found nowhere else.
const DIGITS = "482913"
const A = {
  firstName: `Mesh"网格 one`,
  // A point once long enough for pages of its own, then shortened.
  oldPoint: `An old long point"旧要点 ${DIGITS}`,
  // The note as first written, before it was written again.
  firstNote: `The first note"初稿 ${DIGITS}`,
  name: `Mesh"网格 ${DIGITS}`,
  point: `Gateways"入口 ${DIGITS}`,
  answer: `My answer"答案 ${DIGITS}`,
  piece: `The tutor's piece"讲解 ${DIGITS}`,
  note: `A note"笔记 ${DIGITS}`,
  page: `The page text"网页 ${DIGITS}`,
  quote: `The page text"网页`,
  // A page's address cannot hold a quote; it holds the digits.
  url: `https://planted.test/${DIGITS}`,
  // What the tutor looked up (v2.4 D9).
  query: `What was asked"查询 ${DIGITS}`,
}
const C = {
  name: `Sourdough"酸面包 731245`,
  point: `Starter"酵头 731245`,
  note: `Rising"发酵 731245`,
  material: `Flour"面粉 731245`,
}
const deletedValues = Object.values(A)
// The title is in the memory texts on purpose, so a file search cannot tell
// their copy from the subject's; rows are searched for it without that table.
const deletedInFiles = deletedValues.filter((v) => v !== A.name)
const OLD = `An old line"旧行 905317`
const keptValues = Object.values(C)

const PAGES: Record<string, string> = {
  [A.url]: `${A.page}. More words about the mesh's door.`,
  "https://docs.test/two": "Another page about rules and headers.",
}

/** Captures every console method and both streams while a test runs (D18). */
function captureLogs(): string[] {
  const out: string[] = []
  for (const m of ["log", "info", "warn", "error", "debug", "trace"] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      out.push(format(...a))
    })
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream)
    vi.spyOn(stream, "write").mockImplementation(((
      chunk: unknown,
      ...rest: unknown[]
    ) => {
      out.push(String(chunk))
      return (write as (...a: unknown[]) => boolean)(chunk, ...rest)
    }) as typeof stream.write)
  }
  return out
}

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-delete-"))
  fake = new FakeChatGPT("https://chatgpt.fake.test")
  clearJwksCache()
  clearDiscoveryCache()
  chatgpt = new ChatGPTConnection({
    db,
    store: new CredentialStore(join(dir, "credentials")),
    endpoints: fake.endpoints,
    fetch: fake.fetch,
    revoke: { sleep: async () => {} },
  })
  const { url } = chatgpt.beginAuthorization({ redirectUri: callbackUri(1455) })
  const r = await chatgpt.completeAuthorization(
    new URL(await fake.authorize(url)).searchParams
  )
  if (r.outcome !== "connected") throw new Error(r.outcome)
  clock = Date.parse("2026-12-22T12:00:00Z")
  fetched = []
  deps = {
    db,
    connection: chatgpt,
    now: () => clock,
    afterTickMs: 20,
    fetchPage: async (url: string, opts?: { signal?: AbortSignal }) => {
      opts?.signal?.throwIfAborted()
      fetched.push(url)
      const text = PAGES[url]
      if (text === undefined) throw new Error("no such page")
      return {
        url,
        status: 200,
        contentType: "text/plain",
        text,
        truncated: false,
      }
    },
  }
  logs = captureLogs()
})

afterEach(async () => {
  await idle()
  await afterIdle()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  setDeleteHooks({ reset: true })
  if (db.$client.open) t.close()
  else rmSync(dirname(t.path), { recursive: true, force: true })
  rmSync(dir, { recursive: true, force: true })
})

const dataDir = () => dirname(t.path)
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const tutor = (s: TutorScript) => ({ tutor: s })
const text = (s: string) => ({ type: "text", text: s })
const question = (s: string) => ({ type: "question", text: s })
const json = (o: object) => ({ text: JSON.stringify(o) })
const search = (...urls: string[]) =>
  json({ pages: urls.map((url) => ({ url, title: "A page" })) })

async function until(ok: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out")
    await sleep(10)
  }
}

/** Both forms of a value as bytes: as written, and as JSON writes it in a string. */
const forms = (v: string) => [v, JSON.stringify(v).slice(1, -1)]

function filesUnder(root: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(root)) {
    const path = join(root, name)
    // The daily backups and the copies before an upgrade keep it (plan line 135).
    if (root === dataDir() && name === "backups") continue
    if (statSync(path).isDirectory()) out.push(...filesUnder(path))
    else out.push(path)
  }
  return out
}

/** Where each value is found in the data folder's files (D15). */
function inFiles(values: string[], files = filesUnder(dataDir())): string[] {
  const hits: string[] = []
  for (const file of files) {
    const bytes = readFileSync(file)
    for (const v of values)
      for (const f of forms(v))
        if (bytes.includes(Buffer.from(f, "utf8")))
          hits.push(`${v} in ${file.slice(dataDir().length + 1)}`)
  }
  return hits
}

/** Where each value is found in the rows of every table `sqlite_master` lists (D15). */
function inRows(values: string[], skip: string[] = []): string[] {
  const hits: string[] = []
  const tables = db.$client
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as { name: string }[]
  for (const { name } of tables) {
    if (skip.includes(name)) continue
    const rows = db.$client.prepare(`SELECT * FROM "${name}"`).all() as Record<
      string,
      unknown
    >[]
    for (const row of rows)
      for (const cell of Object.values(row))
        for (const v of values)
          for (const f of forms(v))
            if (String(cell).includes(f)) hits.push(`${v} in ${name}`)
  }
  return hits
}

const inLogs = (values: string[]) =>
  values.filter((v) => forms(v).some((f) => logs.some((l) => l.includes(f))))

function threeSubjects(): Seed {
  return {
    memory: {
      // Both texts name the deleted subject on purpose (spec SC-001).
      learner: `Learning ${A.name} for work.`,
      notes: `Slow down on ${A.name}.`,
    },
    subjects: [
      {
        id: "s1",
        name: null,
        lastWorkedAt: -1000,
        points: [
          { id: "p1", text: "The sidecar", taughtDay: "2026-12-20" },
          { id: "p2", text: "Routing rules" },
          { id: "p3", text: A.point },
        ],
        lessons: [
          { id: "a1", number: 1, ended: true, note: A.note },
          // Its next lesson: started, and prepared by Plato in the seed below.
          { id: "a2", number: 2, started: true, prepared: false },
        ],
      },
      {
        id: "s2",
        name: null,
        lastWorkedAt: -2000,
        lessons: [{ id: "m2", number: 1, agreed: false, started: true }],
      },
      {
        id: "s3",
        name: C.name,
        lastWorkedAt: -3000,
        points: [{ id: "q1", text: C.point }],
        lessons: [
          {
            id: "c1",
            number: 1,
            ended: true,
            note: C.note,
            material: C.material,
          },
          // Its next lesson already prepared, so no job of its own runs.
          { id: "c2", number: 2, started: false },
        ],
      },
    ],
  }
}

/** The rows that must not change: the memory and the other two subjects (spec SC-001). */
function keptRows(): string {
  const ids = ["s2", "s3"]
  const lessons = db
    .select()
    .from(lesson)
    .where(inArray(lesson.subjectId, ids))
    .all()
  const lessonIds = lessons.map((l) => l.id)
  return JSON.stringify({
    memory: db.select().from(tutorMemory).all(),
    subjects: db.select().from(subject).where(inArray(subject.id, ids)).all(),
    points: db.select().from(point).where(inArray(point.subjectId, ids)).all(),
    lessons,
    turns: db
      .select()
      .from(turn)
      .where(inArray(turn.lessonId, lessonIds))
      .all(),
    entries: db
      .select()
      .from(entry)
      .where(inArray(entry.lessonId, lessonIds))
      .all(),
    sources: db
      .select()
      .from(source)
      .where(inArray(source.subjectId, ids))
      .all(),
  })
}

/**
 * The spec's three subjects, the first one seeded through Plato's own paths so
 * older copies exist as on a real database (plan SC-001): named twice, a note
 * written twice, a turn's piece saved and then its turn updated, a page fetched and kept by preparing.
 */
async function seedThroughPlato(): Promise<void> {
  seedV2(db, threeSubjects(), clock)
  const { setName } = await import("../tutor/meeting")
  // Named, then renamed, by a release before this one: `secure_delete` was
  // off, so the first name sits in freed space only VACUUM removes (D16).
  db.$client.pragma("secure_delete = OFF")
  setName(db, "s1", A.firstName)
  setName(db, "s1", A.name)
  // Its overflow pages go to the free list unzeroed; only VACUUM drops them.
  db.update(point)
    .set({ text: `${A.oldPoint} ${"x".repeat(12_000)}` })
    .where(eq(point.id, "p2"))
    .run()
  db.update(point)
    .set({ text: "Routing rules" })
    .where(eq(point.id, "p2"))
    .run()
  // The note, written twice by what saves it. It saves a lesson's note once,
  // so the mark is taken off before each.
  for (const explanation of [A.firstNote, A.note]) {
    db.update(lesson)
      .set({ noteSavedAt: null })
      .where(eq(lesson.id, "a1"))
      .run()
    const checked = checkAfter(db, "a1", { explanation })
    expect(applyAfter(db, "a1", checked, "2026-12-22", clock)).toBe(true)
  }
  db.$client.pragma("secure_delete = ON")
  fake.respondWith(
    search(A.url),
    json({
      facts: [
        {
          point: "p3",
          text: "A gateway is a door.",
          page: "Page 1",
          quote: A.quote,
        },
      ],
      cautions: [],
    })
  )
  kickAfter(deps)
  await afterIdle()
  const a2 = db.select().from(lesson).where(eq(lesson.id, "a2")).get()!
  expect(a2.prepareFailure).toBeNull()
  expect(a2.preparedAt).not.toBeNull()
  expect(a2.material).not.toBeNull()
  fake.respondWith(tutor({ pieces: [text(A.piece), question("Clear?")] }))
  const said = say({ ...deps, prepare: false }, "a2", {
    id: "u-planted-1",
    text: A.answer,
  })
  expect(said.status).toBe(200)
  await idle()
  db.insert(lookup)
    .values({
      turnId: db.select().from(turn).where(eq(turn.lessonId, "a2")).get()!.id,
      step: 1,
      kind: "search",
      query: A.query,
      startedAt: 1,
    })
    .run()
}

describe("SC-001: what is left", () => {
  it("leaves no planted value of the subject in any row or file, and the rest byte for byte", async () => {
    await seedThroughPlato()
    // Every planted value is there before, in a row (the search works).
    // The first name, the first note and the old point are in no row by now,
    // only in what the files still hold.
    const freed = [A.firstName, A.firstNote, A.oldPoint]
    expect(
      new Set(inRows(deletedValues).map((h) => h.split(" in ")[0]))
    ).toEqual(new Set(deletedValues.filter((v) => !freed.includes(v))))
    for (const v of freed) expect(inFiles([v]).length, v).toBeGreaterThan(0)
    const backup = join(
      dataDir(),
      "backups",
      "plato-2026-12-22T11-00-00-000Z",
      "plato.db"
    )
    mkdirSync(dirname(backup), { recursive: true })
    backupDb(t.path, backup)
    const before = keptRows()
    const order = subjectIds(db).filter((id) => id !== "s1")

    const answer = deleteSubject(deps, "s1")
    expect(answer.status).toBe(200)
    // Its own lessons, and no other subject's (D27).
    expect(answer.body).toEqual({ deleted: true, lessonIds: ["a1", "a2"] })
    expect(await answer.cleaned).toBe(true)

    expect(inRows(deletedValues, ["tutor_memory"])).toEqual([])
    expect(inFiles(deletedInFiles)).toEqual([])
    // Positive control: the untouched subject's values are still found.
    for (const v of keptValues)
      expect(inFiles([v]).length, v).toBeGreaterThan(0)
    // A backup made just before still holds the subject (spec Edge Cases).
    expect(inFiles([A.name], [backup]).length).toBeGreaterThan(0)
    expect(keptRows()).toBe(before)
    expect(subjectIds(db)).toEqual(order)
    expect(inLogs([...deletedValues, ...keptValues])).toEqual([])
  })

  it("a second request for the same id answers 404, and an unknown id 404 (D12)", async () => {
    seedV2(db, threeSubjects(), clock)
    const first = deleteSubject(deps, "s1")
    expect(first.status).toBe(200)
    await first.cleaned
    expect(deleteSubject(deps, "s1")).toMatchObject({
      status: 404,
      body: { error: "No such subject" },
    })
    expect(deleteSubject(deps, "nope")).toMatchObject({
      status: 404,
      body: { error: "No such subject" },
    })
  })

  it("the transaction failing leaves the subject whole and answers 500; trying again deletes it (D12, D13)", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    seedV2(db, threeSubjects(), clock)
    setDeleteHooks({ failOnce: true })
    const before = JSON.stringify(db.select().from(lesson).all())
    const failed = deleteSubject(deps, "s1")
    expect(failed.status).toBe(500)
    expect(failed.body).toEqual({ error: "Couldn't delete" })
    expect(JSON.stringify(db.select().from(lesson).all())).toBe(before)
    expect(deleteHooks().failOnce).toBe(false)
    const again = deleteSubject(deps, "s1")
    expect(again.status).toBe(200)
    await again.cleaned
    expect(
      db.select().from(subject).where(eq(subject.id, "s1")).get()
    ).toBeUndefined()
  })

  it("a failure that quotes the subject logs only the fixed line (D12)", async () => {
    seedV2(db, threeSubjects(), clock)
    // A real error from SQLite, its message holding a planted value.
    db.$client.exec(
      `CREATE TRIGGER planted BEFORE DELETE ON subject BEGIN SELECT RAISE(ABORT, '${A.name}'); END`
    )
    const failed = deleteSubject(deps, "s1")
    expect(failed.status).toBe(500)
    expect(logs).toContain("Deleting a subject failed; it is left whole.")
    expect(inLogs(deletedValues)).toEqual([])
    db.$client.exec("DROP TRIGGER planted")
  })

  it("the hook is not read with test hooks off (D13)", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "0")
    seedV2(db, threeSubjects(), clock)
    setDeleteHooks({ failOnce: true })
    const answer = deleteSubject(deps, "s1")
    expect(answer.status).toBe(200)
    await answer.cleaned
  })

  it("wakes each of the subject's lessons, so their pages and Today hear of it (plan step 3)", async () => {
    seedV2(db, threeSubjects(), clock)
    const woken: string[] = []
    const off = ["a1", "a2", "c1"].map((id) =>
      onLessonChange(id, () => woken.push(id))
    )
    const answer = deleteSubject(deps, "s1")
    await answer.cleaned
    off.forEach((f) => f())
    expect(woken.sort()).toEqual(["a1", "a2"])
  })
})

describe("D17: every table either cascades from subject or is on a list", () => {
  const MAY_HOLD_TEXT = ["tutor_memory", "settings"]
  const NO_TEXT = [
    "chatgpt_registration",
    "chatgpt_connection",
    "__drizzle_migrations",
    "sqlite_sequence",
  ]

  function check(sqlite: Database.Database): string[] {
    const tables = (
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]
    ).map((r) => r.name)
    const refs = new Map(
      tables.map((name) => [
        name,
        sqlite.prepare(`PRAGMA foreign_key_list("${name}")`).all() as {
          table: string
          on_delete: string
        }[],
      ])
    )
    // Tables whose references reach `subject`, and whether every step cascades.
    const reaches = new Map<string, boolean>([["subject", true]])
    for (let changed = true; changed;) {
      changed = false
      for (const [name, list] of refs)
        for (const r of list)
          if (reaches.has(r.table)) {
            const ok =
              reaches.get(r.table)! && r.on_delete.toUpperCase() === "CASCADE"
            const was = reaches.get(name)
            if (was === undefined || (was && !ok)) {
              reaches.set(name, (was ?? true) && ok)
              changed = true
            }
          }
    }
    const problems: string[] = []
    for (const [name, ok] of reaches)
      if (!ok) problems.push(`${name} reaches subject without cascade`)
    const placed = new Set([...reaches.keys(), ...MAY_HOLD_TEXT, ...NO_TEXT])
    for (const name of tables)
      if (!placed.has(name)) problems.push(`${name} is on no list`)
    for (const name of [...MAY_HOLD_TEXT, ...NO_TEXT])
      if (!tables.includes(name))
        problems.push(`${name} is listed but not a table`)
    return problems
  }

  // A live v2 database has v1's course tables dropped by the upgrade
  // (`lib/upgrade/courses.ts:392`); the test database keeps every migration's.
  beforeEach(() => {
    db.$client.pragma("foreign_keys = OFF")
    for (const name of COURSE_TABLES)
      db.$client.exec(`DROP TABLE IF EXISTS "${name}"`)
    db.$client.pragma("foreign_keys = ON")
  })

  it("holds for the live schema", () => {
    expect(check(db.$client)).toEqual([])
  })

  it("fails for a table with a plain foreign key to subject (mutation)", () => {
    db.$client.exec(
      "CREATE TABLE extra (id TEXT PRIMARY KEY, subject_id TEXT REFERENCES subject(id))"
    )
    expect(check(db.$client)).toEqual(["extra reaches subject without cascade"])
  })

  it("fails for a table on no list", () => {
    db.$client.exec("CREATE TABLE loose (id TEXT PRIMARY KEY)")
    expect(check(db.$client)).toEqual(["loose is on no list"])
  })
})

describe("D16: secure_delete matters when VACUUM has not run", () => {
  // A small row written once, last, never moved by a page split (plan SC-001).
  function plantLast(): void {
    seedV2(db, threeSubjects(), clock)
    db.insert(point)
      .values({ id: "planted", subjectId: "s1", text: A.point, position: 99 })
      .run()
  }
  const failingVacuum = () => {
    throw new Error("VACUUM made to fail")
  }

  it("baseline: on, with VACUUM failed and the checkpoint run, finds 0", async () => {
    plantLast()
    const answer = deleteSubject(deps, "s1", { vacuum: failingVacuum })
    expect(await answer.cleaned).toBe(false)
    expect(statSync(`${t.path}-wal`).size).toBe(0) // the checkpoint ran
    expect(inFiles([A.point])).toEqual([])
  })

  it("off, in the same state, the value is found (the control)", async () => {
    plantLast()
    db.$client.pragma("secure_delete = OFF")
    const answer = deleteSubject(deps, "s1", { vacuum: failingVacuum })
    expect(await answer.cleaned).toBe(false)
    expect(inFiles([A.point]).length).toBeGreaterThan(0)
  })
})

describe("D9: the clean-up after a delete", () => {
  it("a reader holding the log makes the checkpoint busy; past 5 s it gives up, the log keeps the value, and the next start removes it", async () => {
    seedV2(db, threeSubjects(), clock)
    db.$client.pragma("wal_checkpoint(TRUNCATE)")
    const reader = new Database(t.path)
    reader.prepare("BEGIN").run()
    reader.prepare("SELECT count(*) FROM subject").get()
    db.insert(point)
      .values({ id: "planted", subjectId: "s1", text: A.point, position: 99 })
      .run()
    // It really is busy.
    db.$client.pragma("busy_timeout = 0")
    expect(
      (db.$client.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[])[0]
        .busy
    ).toBe(1)
    db.$client.pragma("busy_timeout = 5000")

    const answer = deleteSubject(deps, "s1")
    expect(await answer.cleaned).toBe(false)
    expect(inFiles([A.point], [`${t.path}-wal`]).length).toBeGreaterThan(0)
    expect(db.$client.pragma("busy_timeout", { simple: true })).toBe(5000)
    expect(logs.some((l) => l.includes("did not finish"))).toBe(true)

    reader.prepare("COMMIT").run()
    reader.close()
    db.$client.close()
    cleanAtStart(t.path)
    expect(inFiles([A.point])).toEqual([])
  }, 15_000)

  it("released within 5 s, a later try finishes and the value is gone", async () => {
    seedV2(db, threeSubjects(), clock)
    db.$client.pragma("wal_checkpoint(TRUNCATE)")
    const reader = new Database(t.path)
    reader.prepare("BEGIN").run()
    reader.prepare("SELECT count(*) FROM subject").get()
    db.insert(point)
      .values({ id: "planted", subjectId: "s1", text: A.point, position: 99 })
      .run()
    const answer = deleteSubject(deps, "s1")
    setTimeout(() => {
      reader.prepare("COMMIT").run()
      reader.close()
    }, 500)
    expect(await answer.cleaned).toBe(true)
    expect(db.$client.pragma("busy_timeout", { simple: true })).toBe(5000)
    expect(inFiles([A.point])).toEqual([])
  }, 15_000)
})

describe("D9: VACUUM busy while another connection writes", () => {
  async function heldWriter(
    releaseAfterMs: number
  ): Promise<{ cleaned: boolean; ms: number }> {
    seedV2(db, threeSubjects(), clock)
    db.insert(point)
      .values({ id: "planted", subjectId: "s1", text: OLD, position: 99 })
      .run()
    const answer = deleteSubject(deps, "s1")
    // Taken before the clean-up's first try, which waits for setImmediate.
    const writer = new Database(t.path)
    writer.prepare("BEGIN IMMEDIATE").run()
    // It really is busy: VACUUM with no wait is refused.
    db.$client.pragma("busy_timeout = 0")
    expect(() => db.$client.exec("VACUUM")).toThrow(/SQLITE_BUSY|locked/)
    db.$client.pragma("busy_timeout = 5000")
    const started = Date.now()
    setTimeout(() => {
      writer.prepare("ROLLBACK").run()
      writer.close()
    }, releaseAfterMs)
    const cleaned = await answer.cleaned
    const ms = Date.now() - started
    await sleep(Math.max(0, releaseAfterMs - ms) + 50)
    return { cleaned, ms }
  }

  it("released within 5 s, VACUUM is tried again and finishes, and the value is gone", async () => {
    const { cleaned } = await heldWriter(1000)
    expect(cleaned).toBe(true)
    expect(db.$client.pragma("busy_timeout", { simple: true })).toBe(5000)
    expect(inFiles([OLD])).toEqual([])
  }, 15_000)

  it("held past 5 s, it gives up and leaves it to the next start", async () => {
    const { cleaned, ms } = await heldWriter(6500)
    expect(cleaned).toBe(false)
    expect(ms).toBeGreaterThanOrEqual(5000)
    expect(db.$client.pragma("busy_timeout", { simple: true })).toBe(5000)
    db.$client.close()
    cleanAtStart(t.path)
    expect(inFiles([OLD])).toEqual([])
  }, 20_000)
})

describe("D11: the clean-up and the daily backup never run together", () => {
  it("the clean-up waits while a backup runs", async () => {
    let backup = true
    let vacuumedAt = 0
    const sqlite = new Database(t.path)
    const done = cleanUp(sqlite, {
      backupRunning: () => backup,
      sleep: (ms) => sleep(Math.min(ms, 20)),
      vacuum: (s) => {
        vacuumedAt = Date.now()
        s.exec("VACUUM")
      },
    })
    await sleep(150)
    expect(vacuumedAt).toBe(0)
    expect(cleanUpPending()).toBe(true)
    const released = Date.now()
    backup = false
    expect(await done).toBe(true)
    expect(vacuumedAt).toBeGreaterThanOrEqual(released)
    expect(cleanUpPending()).toBe(false)
    sqlite.close()
  })

  it("the daily backup skips its turn while a clean-up waits, and runs at the next check", async () => {
    const runs: string[] = []
    const daily = new DailyBackup({
      dbPath: t.path,
      now: () => clock,
      zone: () => "UTC",
      run: async (dest) => {
        runs.push(dest)
        return { ok: true, output: "" }
      },
      log: { error: () => {}, info: () => {} },
    })
    let hold = true
    const sqlite = new Database(t.path)
    const done = cleanUp(sqlite, {
      backupRunning: () => hold,
      sleep: (ms) => sleep(Math.min(ms, 20)),
    })
    await daily.check()
    expect(runs).toEqual([])
    hold = false
    await done
    sqlite.close()
    await daily.check()
    expect(runs).toHaveLength(1)
    rmSync(join(dataDir(), "backups"), { recursive: true, force: true })
  })
})

describe("D10: the start", () => {
  it("removes an old value from a freed cell of a page still in use, though freelist_count is 0", () => {
    db.$client.pragma("secure_delete = OFF")
    seedV2(db, threeSubjects(), clock)
    db.update(point).set({ text: OLD }).where(eq(point.id, "p1")).run()
    db.update(point).set({ text: "x" }).where(eq(point.id, "p1")).run()
    db.$client.pragma("wal_checkpoint(TRUNCATE)")
    expect(db.$client.pragma("freelist_count", { simple: true })).toBe(0)
    expect(inFiles([OLD]).length).toBeGreaterThan(0)
    db.$client.close()
    cleanAtStart(t.path)
    expect(inFiles([OLD])).toEqual([])
  })

  it("runs after the migration and before the daily backup and the worker", () => {
    const src = readFileSync(join(process.cwd(), "instrumentation.ts"), "utf8")
    const at = (s: string) => src.indexOf(s)
    // The tidying is part of v3's removal (v3 D116).
    const removal = at("removeBeforeV3OrExit({")
    expect(removal).toBeGreaterThan(at("migrateOrExit()"))
    expect(removal).toBeLessThan(at("startDailyBackup()"))
    expect(removal).toBeLessThan(at("startWorker()"))
  })

  it("checkpoints even when VACUUM fails, and logs one fixed line", () => {
    seedV2(db, threeSubjects(), clock)
    db.$client.pragma("wal_checkpoint(TRUNCATE)")
    db.insert(point)
      .values({ id: "planted", subjectId: "s1", text: OLD, position: 99 })
      .run()
    expect(inFiles([OLD], [`${t.path}-wal`]).length).toBeGreaterThan(0)
    const lines: string[] = []
    cleanAtStart(
      t.path,
      { error: (...a: unknown[]) => lines.push(format(...a)) },
      () => {
        // The error quotes the subject; the log line must not (D10).
        throw new Error(`VACUUM made to fail: ${A.name}`)
      }
    )
    expect(statSync(`${t.path}-wal`).size).toBe(0)
    expect(lines).toEqual([
      "Plato could not tidy its database at start; it will try again.",
    ])
  })

  it("logs a fixed line when it cannot run, and the start goes on", () => {
    const lines: string[] = []
    writeFileSync(join(dataDir(), "broken.db"), "not a database " + A.name)
    cleanAtStart(join(dataDir(), "broken.db"), {
      error: (...a: unknown[]) => lines.push(format(...a)),
    })
    expect(lines).toEqual([
      "Plato could not tidy its database at start; it will try again.",
    ])
  })
})

describe("SC-003: stopped partway", () => {
  for (const point of ["after-commit", "after-vacuum"] as const)
    it(`killed with SIGKILL ${point}, the next start leaves nothing (D14)`, async () => {
      await seedThroughPlato()
      db.$client.close()
      const r = spawnSync(
        "node",
        [
          "--conditions=react-server",
          "--import",
          "tsx",
          join(process.cwd(), "test/delete-kill-child.ts"),
          t.path,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_OPTIONS: "",
            PLATO_TEST_HOOKS: "1",
            PLATO_DELETE_STOP: point,
          },
        }
      )
      expect(r.signal, r.stderr).toBe("SIGKILL")
      expect(r.stdout).toBe("")
      // The delete committed, and the files still hold the subject.
      const check = new Database(t.path, { readonly: true })
      expect(
        check.prepare("SELECT count(*) AS n FROM subject WHERE id = 's1'").get()
      ).toEqual({ n: 0 })
      check.close()
      expect(inFiles(deletedInFiles).length).toBeGreaterThan(0)
      cleanAtStart(t.path)
      expect(inFiles(deletedInFiles)).toEqual([])
    }, 30_000)

  it("after the commit and before VACUUM, the next start leaves nothing", async () => {
    await seedThroughPlato()
    // A clean-up that never starts is a Plato stopped after the commit.
    deleteSubject(deps, "s1", {
      backupRunning: () => true,
      sleep: () => new Promise(() => {}),
    })
    db.$client.close()
    cleanAtStart(t.path)
    expect(inFiles(deletedInFiles)).toEqual([])
  })

  it("after VACUUM and before the checkpoint, the next start leaves nothing", async () => {
    await seedThroughPlato()
    const answer = deleteSubject(deps, "s1", {
      stop: () => {
        throw new Error("stopped after VACUUM")
      },
    })
    expect(await answer.cleaned).toBe(false)
    db.$client.close()
    cleanAtStart(t.path)
    expect(inFiles(deletedInFiles)).toEqual([])
  })

  it("PLATO_DELETE_STOP kills the process at its point, only with test hooks on (D14)", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true)
    vi.stubEnv("PLATO_DELETE_STOP", "after-commit")
    vi.stubEnv("PLATO_TEST_HOOKS", "0")
    stopAt("after-commit")
    expect(kill).not.toHaveBeenCalled()
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    stopAt("after-vacuum")
    expect(kill).not.toHaveBeenCalled()
    stopAt("after-commit")
    expect(kill).toHaveBeenCalledWith(process.pid, "SIGKILL")
    vi.stubEnv("PLATO_DELETE_STOP", "nowhere")
    expect(() => stopAt("after-commit")).toThrow('no such point "nowhere"')
  })
})

describe("SC-002: the subject's work stops", () => {
  const WORKER_MS = 60_000
  interface Seen {
    subject: "s1" | "s3" | "?"
    signal?: AbortSignal
    outcome?: "answered" | "aborted" | "failed"
  }
  let seen: Seen[]
  let release: () => void

  /** The subjects of SC-002, with no memory, so a call names one subject only. */
  function seedWork(o: {
    noteDue: "s1" | "s3" | null
    s1Prepared: boolean
  }): void {
    seedV2(
      db,
      {
        subjects: [
          {
            id: "s1",
            name: A.name,
            lastWorkedAt: -1000,
            points: [{ id: "p3", text: A.point }],
            lessons: [
              {
                id: "a1",
                number: 1,
                ended: true,
                note: o.noteDue === "s1" ? undefined : A.note,
              },
              { id: "a2", number: 2, started: true, prepared: o.s1Prepared },
            ],
          },
          {
            id: "s3",
            name: C.name,
            lastWorkedAt: -3000,
            points: [{ id: "q1", text: C.point }],
            lessons: [
              {
                id: "c1",
                number: 1,
                ended: true,
                note: o.noteDue === "s3" ? undefined : C.note,
              },
              { id: "c2", number: 2, started: false, prepared: false },
            ],
          },
        ],
      },
      clock
    )
  }

  /** Records every call with its subject; the first is held until `release`. */
  function holdFirst(): void {
    seen = []
    let gate: Promise<void> | null = new Promise<void>((r) => (release = r))
    const respond = chatgpt.respond.bind(chatgpt)
    deps = {
      ...deps,
      connection: {
        activeRegistrationId: () => chatgpt.activeRegistrationId(),
        clearUsageLimit: (r: string) => chatgpt.clearUsageLimit(r),
        respond: async (
          reg: string,
          req: unknown,
          opts?: { signal?: AbortSignal }
        ) => {
          const body = JSON.stringify(req)
          const s: Seen = {
            subject: body.includes(DIGITS)
              ? "s1"
              : body.includes("731245")
                ? "s3"
                : "?",
            signal: opts?.signal,
          }
          seen.push(s)
          const g = gate
          gate = null
          if (g) await g
          try {
            const r = await respond(reg, req as never, opts as never)
            s.outcome = "answered"
            return r
          } catch (error) {
            s.outcome =
              (error as { kind?: string }).kind === "aborted"
                ? "aborted"
                : "failed"
            throw error
          }
        },
      } as unknown as CallDeps["connection"],
    }
  }

  /** Every lesson of s1 is listened to from here on. */
  function listen(): string[] {
    const woken: string[] = []
    for (const id of ["a1", "a2"]) onLessonChange(id, () => woken.push(id))
    return woken
  }

  /** Five minutes on the test's clock, in the worker's steps, with its tick. */
  async function fiveMinutes(): Promise<void> {
    for (let at = 0; at <= 5 * MIN; at += WORKER_MS) {
      clock += WORKER_MS
      tick(deps)
      await sleep(30)
      await afterIdle()
      await idle()
    }
  }

  // An answer that names neither subject, so whoever takes it is still known.
  const late = () => fake.respondWith(search("https://docs.test/two"))

  async function deleteHeld(): Promise<string[]> {
    expect(seen[0].subject).toBe("s1")
    expect(seen[0].signal?.aborted).toBe(false)
    const answer = deleteSubject(deps, "s1")
    expect(answer.status).toBe(200)
    expect(seen[0].signal?.aborted).toBe(true)
    const woken = listen()
    late()
    release()
    await until(() => seen[0].outcome !== undefined)
    await answer.cleaned
    return woken
  }

  async function noMoreForS1(woken: string[]): Promise<void> {
    const before = seen.length
    await fiveMinutes()
    // The other subject's call was made on this clock, after the delete.
    expect(seen.slice(1).some((s) => s.subject === "s3")).toBe(true)
    expect(seen.filter((s) => s.subject === "s1")).toHaveLength(1)
    expect(seen.length).toBeGreaterThanOrEqual(before)
    expect(seen[0].outcome).toBe("aborted")
    expect(woken).toEqual([])
    expect(
      logs.filter((l) => /After the lesson|failed|lesson call/i.test(l))
    ).toEqual([])
    expect(inLogs([...deletedValues, ...keptValues])).toEqual([])
  }

  it("preparing held: its call sees the abort, writes nothing, and no call for the subject follows", async () => {
    seedWork({ noteDue: null, s1Prepared: false })
    holdFirst()
    kickAfter(deps)
    await until(() => seen.length === 1)
    expect(afterRunning("a2")).toBe(true)
    await noMoreForS1(await deleteHeld())
  })

  it("the note held: the same", async () => {
    seedWork({ noteDue: "s1", s1Prepared: true })
    holdFirst()
    kickAfter(deps)
    await until(() => seen.length === 1)
    expect(afterRunning("a1")).toBe(true)
    await noMoreForS1(await deleteHeld())
  })

  it("a lesson turn held: the same, and no piece or failure is saved", async () => {
    seedWork({ noteDue: null, s1Prepared: true })
    holdFirst()
    fake.respondWith(tutor({ pieces: [text(A.piece), question("Clear?")] }))
    const said = say({ ...deps, prepare: false }, "a2", {
      id: "u-held-001",
      text: A.answer,
    })
    expect(said.status).toBe(200)
    await until(() => seen.length === 1)
    // The scripted turn is still queued: the held call has not taken it.
    expect(seen[0].subject).toBe("s1")
    expect(seen[0].signal?.aborted).toBe(false)
    const answer = deleteSubject(deps, "s1")
    expect(seen[0].signal?.aborted).toBe(true)
    const woken = listen()
    release()
    await until(() => seen[0].outcome !== undefined)
    await idle()
    await answer.cleaned
    await noMoreForS1(woken)
  })

  it("a lesson that was due and not started is not started after the delete", async () => {
    // s3's note runs first and is held; s1's preparing waits behind it.
    seedWork({ noteDue: "s3", s1Prepared: false })
    holdFirst()
    kickAfter(deps)
    await until(() => seen.length === 1)
    expect(seen[0].subject).toBe("s3")
    expect(afterRunning("c1")).toBe(true)
    expect(afterRunning("a2")).toBe(false)
    const answer = deleteSubject(deps, "s1")
    await answer.cleaned
    const woken = listen()
    release()
    await afterIdle()
    await fiveMinutes()
    expect(seen.some((s) => s.subject === "s1")).toBe(false)
    expect(seen.filter((s) => s.subject === "s3").length).toBeGreaterThan(0)
    expect(woken).toEqual([])
  })

  it("a delete that fails leaves the held turn and preparation running, and both save (D7)", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    seedWork({ noteDue: null, s1Prepared: false })
    const releases: (() => void)[] = []
    const signals: (AbortSignal | undefined)[] = []
    const respond = chatgpt.respond.bind(chatgpt)
    deps = {
      ...deps,
      connection: {
        activeRegistrationId: () => chatgpt.activeRegistrationId(),
        clearUsageLimit: (r: string) => chatgpt.clearUsageLimit(r),
        respond: async (
          reg: string,
          req: unknown,
          opts?: { signal?: AbortSignal }
        ) => {
          // The first two calls are held: the preparation's, then the turn's.
          if (releases.length < 2) {
            signals.push(opts?.signal)
            await new Promise<void>((r) => releases.push(r))
          }
          return respond(reg, req as never, opts as never)
        },
      } as unknown as CallDeps["connection"],
    }
    kickAfter(deps)
    await until(() => releases.length === 1)
    expect(afterRunning("a2")).toBe(true)
    expect(say(deps, "a2", { id: "u-held-002", text: A.answer }).status).toBe(
      200
    )
    await until(() => releases.length === 2)

    setDeleteHooks({ failOnce: true })
    expect(deleteSubject(deps, "s1").status).toBe(500)
    expect(signals.map((x) => x?.aborted)).toEqual([false, false])

    // The turn first, then the preparation, each with its own answer.
    fake.respondWith(tutor({ pieces: [text(A.piece), question("Clear?")] }))
    releases[1]()
    await idle()
    fake.respondWith(
      search(A.url),
      json({
        facts: [
          {
            point: "p3",
            text: "A gateway is a door.",
            page: "Page 1",
            quote: A.quote,
          },
        ],
        cautions: [],
      })
    )
    releases[0]()
    await afterIdle()

    const a2 = db.select().from(lesson).where(eq(lesson.id, "a2")).get()!
    expect(a2.failure).toBeNull()
    expect(a2.prepareFailure).toBeNull()
    expect(a2.preparedAt).not.toBeNull()
    expect(a2.material).not.toBeNull()
    const turns = db.select().from(turn).where(eq(turn.lessonId, "a2")).all()
    expect(turns.map((x) => x.state)).toEqual(["done"])
    expect(inRows([A.piece]).length).toBeGreaterThan(0)
  })

  it("a page fetch held: it is aborted and the next page is not fetched", async () => {
    seedWork({ noteDue: null, s1Prepared: false })
    holdFirst()
    release()
    let fetchHeld: AbortSignal | undefined
    const tried: string[] = []
    const plain = deps.fetchPage!
    deps = {
      ...deps,
      fetchPage: (url, opts) => {
        tried.push(url)
        return url === A.url
          ? new Promise((_, reject) => {
              fetchHeld = opts?.signal
              opts?.signal?.addEventListener("abort", () =>
                reject(new Error("fetch aborted"))
              )
            })
          : plain(url, opts)
      },
    }
    fake.respondWith(search(A.url, "https://docs.test/two"))
    kickAfter(deps)
    await until(() => fetchHeld !== undefined)
    const answer = deleteSubject(deps, "s1")
    expect(fetchHeld?.aborted).toBe(true)
    await afterIdle()
    await answer.cleaned
    // Not even tried: the loop stops at the aborted page (D4).
    expect(tried).toEqual([A.url])
    expect(seen.filter((s) => s.subject === "s1")).toHaveLength(1)
  })
})

describe("D18: the log check", () => {
  it("is red on a planted value that Plato's own path logs (positive control)", async () => {
    const plain = deps.fetchPage!
    deps = {
      ...deps,
      fetchPage: async (url, opts) => {
        console.error(`fetching ${A.page}`)
        return plain(url, opts)
      },
    }
    await seedThroughPlato()
    expect(inLogs(deletedValues)).toContain(A.page)
  })
})
