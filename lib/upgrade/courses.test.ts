import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { openDb } from "../db/client"
import {
  applyPendingRestore,
  backup,
  backupDb,
  backupNameAt,
  stageRestore,
} from "../db/files"
import { migrate, migrationsFolder } from "../db/migrate"
import {
  COURSE_FOLDERS,
  COURSE_TABLES,
  KEPT_TABLES,
  V2_TABLES,
  copiesIn,
  copyDay,
  copyNameAt,
  foldersNotHeld,
  holds,
  previousRelease,
  releasesToKeep,
  removeOldCopies,
  tablesNotHeld,
  upgradeCourses,
  type Options,
  type StopPoint,
} from "./courses"

// The copy and the removal (v2 T010, decisions D35 to D49), on the fixed v1.6
// data in test/fixtures/v1.6 and in temporary folders only.

const FIXTURE = join(process.cwd(), "test/fixtures/v1.6")
const NOW = Date.UTC(2026, 11, 20, 10, 0, 0)

const migrateFile = (path: string) => {
  const db = openDb(path)
  try {
    migrate(db)
  } finally {
    db.$client.close()
  }
}

let dir: string
let data: string
const sha = (p: string) =>
  createHash("sha256").update(readFileSync(p)).digest("hex")
const walk = (d: string): string[] =>
  !existsSync(d)
    ? []
    : readdirSync(d)
        .sort()
        .flatMap((n) =>
          statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]
        )

function opts(extra: Partial<Options> = {}): Options {
  return {
    dataDir: data,
    previous: "abc123def456",
    now: () => NOW,
    zone: "UTC",
    migrate: migrateFile,
    ...extra,
  }
}
function tables(path = join(data, "plato.db")): string[] {
  const db = new Database(path, { readonly: true })
  try {
    return db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY 1"
      )
      .pluck()
      .all() as string[]
  } finally {
    db.close()
  }
}
function count(table: string, path = join(data, "plato.db")): number {
  const db = new Database(path, { readonly: true })
  try {
    return db.prepare(`SELECT count(*) FROM "${table}"`).pluck().get() as number
  } finally {
    db.close()
  }
}
/** Everything that is left, as one comparable value. */
function state(): string {
  const files = walk(data)
    .filter(
      (f) =>
        !f.endsWith("plato.db") && !f.includes("-wal") && !f.includes("-shm")
    )
    .map((f) => `${relative(data, f)} ${sha(f)}`)
  const rows = Object.fromEntries(tables().map((t) => [t, count(t)]))
  return JSON.stringify({ files, rows })
}
const copies = () => copiesIn(join(data, "backups"))
const tmps = () =>
  existsSync(join(data, "backups"))
    ? readdirSync(join(data, "backups")).filter((n) => n.endsWith(".tmp"))
    : []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-t010-"))
  data = join(dir, "data")
  cpSync(FIXTURE, data, {
    recursive: true,
    filter: (s) => !/MANIFEST|README|make/.test(s.slice(FIXTURE.length)),
  })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("the fixed v1.6 data", () => {
  it("matches its manifest: every table's rows and every file's SHA-256", () => {
    const m = JSON.parse(readFileSync(join(FIXTURE, "MANIFEST.json"), "utf8"))
    expect(m.commit).toMatch(/^[0-9a-f]{7,}$/)
    expect(sha(join(FIXTURE, "plato.db"))).toBe(m.db_sha256)
    const have: Record<string, string> = {}
    for (const folder of COURSE_FOLDERS)
      for (const f of walk(join(FIXTURE, folder)))
        have[relative(FIXTURE, f)] = sha(f)
    expect(have).toEqual(m.files)
    const live: Record<string, number> = {}
    for (const t of tables(join(FIXTURE, "plato.db")))
      live[t] = count(t, join(FIXTURE, "plato.db"))
    expect(live).toEqual(m.tables)
  })
  it("has a row in every course table, and a v1.6 journal's last migration", () => {
    for (const t of COURSE_TABLES)
      expect(count(t, join(FIXTURE, "plato.db")), t).toBeGreaterThan(0)
    const rows = count("__drizzle_migrations", join(FIXTURE, "plato.db"))
    expect(rows).toBe(12)
    expect(tables(join(FIXTURE, "plato.db"))).not.toContain("subject")
  })
  it("is exactly what the table lists name: the course tables and the kept ones", () => {
    expect(tables(join(FIXTURE, "plato.db")).sort()).toEqual(
      [...COURSE_TABLES, ...KEPT_TABLES].sort()
    )
  })
  it("has a primary key in every course table, so a set comparison cannot miss a row", () => {
    const db = new Database(join(FIXTURE, "plato.db"), { readonly: true })
    for (const t of COURSE_TABLES) {
      const pk = (
        db.prepare(`PRAGMA table_info("${t}")`).all() as { pk: number }[]
      ).filter((c) => c.pk > 0)
      expect(pk.length, t).toBeGreaterThan(0)
    }
    db.close()
  })
  it("drops in an order no table is dropped before one that refers to it", () => {
    const db = new Database(join(FIXTURE, "plato.db"), { readonly: true })
    for (const t of COURSE_TABLES) {
      const refs = (
        db.prepare(`PRAGMA foreign_key_list("${t}")`).all() as {
          table: string
        }[]
      ).map((f) => f.table)
      for (const r of refs)
        if (COURSE_TABLES.includes(r))
          expect(COURSE_TABLES.indexOf(t), `${t} before ${r}`).toBeLessThan(
            COURSE_TABLES.indexOf(r)
          )
    }
    db.close()
  })
})

describe("a whole run", () => {
  it("copies, migrates, drops all 14 tables, removes the folders, keeps the rest", () => {
    const keptBefore = Object.fromEntries(KEPT_TABLES.map((t) => [t, count(t)]))
    const r = upgradeCourses(opts())
    expect(r.copied).toBe("before-v2-20261220-100000")
    expect(r.dropped).toEqual(COURSE_TABLES)
    expect(r.removed.sort()).toEqual([...COURSE_FOLDERS].sort())
    expect(r.refused).toEqual([])
    expect(r.unknown).toEqual([])
    const left = tables()
    for (const t of COURSE_TABLES) expect(left).not.toContain(t)
    for (const t of V2_TABLES) expect(left).toContain(t)
    for (const t of KEPT_TABLES.filter((t) => t !== "__drizzle_migrations"))
      expect(count(t), t).toBe(keptBefore[t])
    expect(count("__drizzle_migrations")).toBe(MIGRATIONS)
    for (const f of COURSE_FOLDERS)
      expect(existsSync(join(data, f))).toBe(false)
  })
  it("leaves a copy that holds every row and file the fixture had, and names the release", () => {
    upgradeCourses(opts())
    const copy = join(data, "backups", copies()[0])
    expect(readFileSync(join(copy, "release.txt"), "utf8")).toBe(
      "abc123def456\n"
    )
    expect(
      tablesNotHeld(join(FIXTURE, "plato.db"), join(copy, "plato.db"))
    ).toEqual([])
    const m = JSON.parse(readFileSync(join(FIXTURE, "MANIFEST.json"), "utf8"))
    for (const [rel, hash] of Object.entries(m.files as Record<string, string>))
      expect(sha(join(copy, rel)), rel).toBe(hash)
    expect(releasesToKeep(join(data, "backups"))).toEqual(["abc123def456"])
  })
  it("names no release when there is no previous (a copy from a restored backup)", () => {
    upgradeCourses(opts({ previous: null }))
    expect(existsSync(join(data, "backups", copies()[0], "release.txt"))).toBe(
      false
    )
    expect(releasesToKeep(join(data, "backups"))).toEqual([])
  })
  it("is not satisfied by a daily backup, which lacks the unfinished builds: its own copy is made first, holds them, and the daily backup is left as it was", () => {
    // The daily backup of a v1.6 database, as the daily job writes it.
    const daily = join(data, "backups", backupNameAt(NOW - 3_600_000))
    mkdirSync(join(data, "backups"), { recursive: true })
    backup(join(data, "plato.db"), join(data, "built"), daily)
    const dailyDb = join(daily, "plato.db")
    // The premise: the backup lacks rows of the database.
    expect(
      tablesNotHeld(join(data, "plato.db"), dailyDb).length
    ).toBeGreaterThan(0)
    const dailyState = walk(daily)
      .filter((f) => !f.includes("-wal") && !f.includes("-shm"))
      .map((f) => `${relative(daily, f)} ${sha(f)}`)
    const r = upgradeCourses(opts())
    expect(r.copied).toBe("before-v2-20261220-100000")
    expect(
      tablesNotHeld(
        join(FIXTURE, "plato.db"),
        join(data, "backups", r.copied!, "plato.db")
      )
    ).toEqual([])
    for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
    expect(
      walk(daily)
        .filter((f) => !f.includes("-wal") && !f.includes("-shm"))
        .map((f) => `${relative(daily, f)} ${sha(f)}`)
    ).toEqual(dailyState)
    expect(copies()).toEqual(["before-v2-20261220-100000"])
  })
  it("with only a daily backup and the copy made to fail, nothing of the courses is removed", () => {
    const daily = join(data, "backups", backupNameAt(NOW - 3_600_000))
    mkdirSync(join(data, "backups"), { recursive: true })
    backup(join(data, "plato.db"), join(data, "built"), daily)
    const rows = Object.fromEntries(tables().map((t) => [t, count(t)]))
    expect(() =>
      upgradeCourses(
        opts({
          stop: (p) => {
            if (p === "db copied") throw new Error("stop")
          },
        })
      )
    ).toThrow("stop")
    expect(Object.fromEntries(tables().map((t) => [t, count(t)]))).toEqual(rows)
    for (const t of COURSE_TABLES) expect(tables()).toContain(t)
    for (const d of ["built", "course-sources", "builds"])
      expect(existsSync(join(data, d))).toBe(true)
    expect(copies()).toEqual([])
  })
  it("does not go on with a paused build: no table of builds is left to resume from, and the copy keeps both paused builds as they were", () => {
    const paused = (path: string) => {
      const db = new Database(path, { readonly: true })
      try {
        return db
          .prepare("SELECT * FROM build WHERE state = 'paused' ORDER BY id")
          .all()
      } finally {
        db.close()
      }
    }
    const before = paused(join(data, "plato.db"))
    expect(before).toHaveLength(2)
    const r = upgradeCourses(opts())
    expect(tables().filter((t) => t.startsWith("build"))).toEqual([])
    const kept = paused(join(data, "backups", r.copied!, "plato.db"))
    expect(kept).toEqual(before)
  })
  it("keeps every value of the learner's settings, not only their count", () => {
    const rowsOf = () => {
      const db = new Database(join(data, "plato.db"), { readonly: true })
      try {
        return {
          settings: db.prepare("SELECT * FROM settings").all(),
          registration: db.prepare("SELECT * FROM chatgpt_registration").all(),
          connection: db.prepare("SELECT * FROM chatgpt_connection").all(),
        }
      } finally {
        db.close()
      }
    }
    const before = rowsOf()
    expect(before.settings.length).toBeGreaterThan(0)
    upgradeCourses(opts())
    const after = rowsOf()
    // The migrations may add a column; every value that was there stays.
    expect(after.settings).toMatchObject(before.settings)
    expect(after.registration).toEqual(before.registration)
    expect(after.connection).toEqual(before.connection)
  })
  it("leaves out a release.txt name that is empty or is a path (D168)", () => {
    const backups = join(data, "backups")
    for (const [i, name] of ["", "../x", "a/b", "a\\b", "ok123"].entries()) {
      const d = join(backups, `before-v2-2026121${i}-040000`)
      mkdirSync(d, { recursive: true })
      writeFileSync(join(d, "release.txt"), `${name}\n`)
    }
    expect(releasesToKeep(backups)).toEqual(["ok123"])
  })
  it("a second run makes no new copy and changes nothing", () => {
    upgradeCourses(opts())
    const once = state()
    const r = upgradeCourses(opts({ now: () => NOW + 86_400_000 }))
    expect(r.copied).toBeNull()
    expect(r.dropped).toEqual([])
    expect(copies()).toHaveLength(1)
    expect(state()).toBe(once)
  })
  it("a v1.6 database without courses makes no copy, and no course table is left", () => {
    for (const f of COURSE_FOLDERS) rmSync(join(data, f), { recursive: true })
    const db = new Database(join(data, "plato.db"))
    db.pragma("foreign_keys = OFF")
    for (const t of COURSE_TABLES) db.exec(`DELETE FROM "${t}"`)
    db.close()
    const r = upgradeCourses(opts())
    expect(r.copied).toBeNull()
    expect(existsSync(join(data, "backups"))).toBe(false)
    expect(r.dropped).toEqual(COURSE_TABLES)
    for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
    expect(count("settings")).toBe(1)
  })
  it("a new install (no database at all) gets a database with no course table, and no copy", () => {
    rmSync(data, { recursive: true })
    mkdirSync(data)
    const r = upgradeCourses(opts())
    expect(r.copied).toBeNull()
    expect(existsSync(join(data, "backups"))).toBe(false)
    for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
    for (const t of V2_TABLES) expect(tables()).toContain(t)
    expect(tables()).toContain("settings")
  })
  it("leaves course folders alone when no database sits beside them", () => {
    rmSync(data, { recursive: true })
    mkdirSync(join(data, "course-sources"), { recursive: true })
    writeFileSync(join(data, "course-sources", "a.txt"), "not Plato's")
    const r = upgradeCourses(opts())
    expect(r.copied).toBeNull()
    expect(r.removed).toEqual([])
    expect(readFileSync(join(data, "course-sources", "a.txt"), "utf8")).toBe(
      "not Plato's"
    )
    expect(existsSync(join(data, "backups"))).toBe(false)
  })
  it("leaves folders of those names alone beside a database that never had the course tables, at the first start and the next", () => {
    rmSync(data, { recursive: true })
    mkdirSync(join(data, "builds"), { recursive: true })
    writeFileSync(join(data, "builds", "mine.txt"), "someone else's")
    for (let i = 0; i < 2; i++) {
      const r = upgradeCourses(opts())
      expect(r.copied).toBeNull()
      expect(r.removed).toEqual([])
      expect(readFileSync(join(data, "builds", "mine.txt"), "utf8")).toBe(
        "someone else's"
      )
    }
    expect(existsSync(join(data, "backups"))).toBe(false)
  })
  it("never drops a table no list names, and reports it", () => {
    const db = new Database(join(data, "plato.db"))
    db.exec(
      "CREATE TABLE mystery (id INTEGER PRIMARY KEY); INSERT INTO mystery VALUES (1)"
    )
    db.close()
    const r = upgradeCourses(opts())
    expect(r.unknown).toEqual(["mystery"])
    expect(tables()).toContain("mystery")
    expect(count("mystery")).toBe(1)
  })
})

const POINTS: StopPoint[] = [
  "start",
  "tmp cleared",
  "db copied",
  "folder copied",
  "copy checked",
  "copy renamed",
  "migrated",
  "table dropped",
  "tables committed",
  "folder removed",
  "end",
]

describe("a kill at every point", () => {
  // The undisturbed end state is the reference.
  let reference = ""
  beforeEach(() => {
    const ref = mkdtempSync(join(tmpdir(), "plato-t010-ref-"))
    const keep = data
    data = join(ref, "data")
    cpSync(keep, data, { recursive: true })
    upgradeCourses(opts())
    reference = state()
    rmSync(ref, { recursive: true, force: true })
    data = keep
  })
  /** How many times each point is called in a whole run. */
  const times: Record<string, number> = {}
  it("names the points it calls, in order, with the counts the decisions give", () => {
    const seen: string[] = []
    upgradeCourses(opts({ stop: (p) => void seen.push(p) }))
    for (const p of seen) times[p] = (times[p] ?? 0) + 1
    expect(seen[0]).toBe("start")
    expect(seen.at(-1)).toBe("end")
    expect(times["folder copied"]).toBe(3)
    expect(times["table dropped"]).toBe(14)
    expect(times["folder removed"]).toBeGreaterThanOrEqual(3)
    expect(times["tables committed"]).toBe(1)
    for (const p of POINTS) expect(times[p], p).toBeGreaterThan(0)
    // The order of the plan: copy, check, rename, migrate, drop, remove.
    const first = (p: string) => seen.indexOf(p)
    expect(first("db copied")).toBeLessThan(first("copy checked"))
    expect(first("copy checked")).toBeLessThan(first("copy renamed"))
    expect(first("copy renamed")).toBeLessThan(first("migrated"))
    expect(first("migrated")).toBeLessThan(first("table dropped"))
    expect(first("tables committed")).toBeLessThan(first("folder removed"))
  })
  for (const point of POINTS) {
    const n =
      point === "table dropped"
        ? 14
        : point === "folder removed"
          ? 3
          : point === "folder copied"
            ? 3
            : 1
    for (const k of [...new Set([1, n])]) {
      it(`killed at ${point} (${k}), one more start ends where an undisturbed one does`, () => {
        let seen = 0
        const kill = (p: StopPoint) => {
          if (p === point && ++seen === k) throw new Error("killed")
        }
        expect(() => upgradeCourses(opts({ stop: kill }))).toThrow("killed")
        // What the kill leaves, by the order of the plan (D36, D47).
        if (["db copied", "folder copied", "copy checked"].includes(point))
          expect([copies().length, tmps().length]).toEqual([0, 1])
        if (["copy renamed", "migrated", "table dropped"].includes(point))
          expect([copies().length, tmps().length]).toEqual([1, 0])
        if (point === "table dropped")
          for (const t of COURSE_TABLES)
            expect(tables(), `${t} at ${k}`).toContain(t)
        // Nothing of the courses is gone without a complete copy holding it.
        if (point !== "end") {
          const have = existsSync(join(data, "backups")) ? copies() : []
          const tablesLeft = tables()
          const dropped = COURSE_TABLES.filter((t) => !tablesLeft.includes(t))
          if (dropped.length > 0) expect(have.length).toBe(1)
        }
        upgradeCourses(opts())
        expect(state()).toBe(reference)
        expect(copies()).toHaveLength(1)
        expect(tmps()).toEqual([])
      })
    }
  }
  it("killed after the copy is renamed and migrated but before the drop, the copy is compared through a duplicate and then holds", () => {
    expect(() =>
      upgradeCourses(
        opts({
          stop: (p) => {
            if (p === "migrated") throw new Error("killed")
          },
        })
      )
    ).toThrow("killed")
    // The copy has v1.6's 12 migrations, the database all of its own.
    expect(
      count(
        "__drizzle_migrations",
        join(data, "backups", copies()[0], "plato.db")
      )
    ).toBe(12)
    expect(count("__drizzle_migrations")).toBe(MIGRATIONS)
    const before = sha(join(data, "backups", copies()[0], "plato.db"))
    const h = holds(join(data, "backups", copies()[0]), opts())
    expect(h).toEqual({ rows: [], folders: [] })
    expect(sha(join(data, "backups", copies()[0], "plato.db"))).toBe(before)
    expect(
      existsSync(join(data, "backups", `${copies()[0]}.compare.tmp`))
    ).toBe(false)
  })
  it("killed with the compare duplicate made, the next start clears it and ends the same", () => {
    expect(() =>
      upgradeCourses(
        opts({
          stop: (p) => {
            if (p === "migrated") throw new Error("killed")
          },
        })
      )
    ).toThrow("killed")
    expect(() =>
      upgradeCourses(
        opts({
          stop: (p) => {
            if (p === "compare copy made") throw new Error("killed again")
          },
        })
      )
    ).toThrow("killed again")
    expect(
      readdirSync(join(data, "backups")).some((n) => n.endsWith(".compare.tmp"))
    ).toBe(true)
    upgradeCourses(opts())
    expect(state()).toBe(reference)
    expect(
      readdirSync(join(data, "backups")).filter((n) => n.endsWith(".tmp"))
    ).toEqual([])
  })
})

describe("a real kill, in a child process", () => {
  for (const [point, k] of [
    ["folder copied", 2],
    ["table dropped", 14],
    ["tables committed", 1],
    ["folder removed", 1],
  ] as const) {
    it(`SIGKILL at ${point} (${k}) leaves what a throw leaves, and the next start ends the same`, () => {
      const child = join(process.cwd(), "lib/upgrade/kill-child.ts")
      const r = spawnSync(
        "node",
        [
          "--conditions=react-server",
          "--import",
          "tsx",
          child,
          data,
          point,
          String(k),
        ],
        { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } }
      )
      expect(r.signal, r.stderr).toBe("SIGKILL")
      if (point === "tables committed") {
        for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
        expect(copies()).toHaveLength(1)
      }
      upgradeCourses(opts())
      const ref = mkdtempSync(join(tmpdir(), "plato-t010-ref-"))
      const keep = data
      data = join(ref, "data")
      cpSync(FIXTURE, data, {
        recursive: true,
        filter: (s) => !/MANIFEST|README|make/.test(s.slice(FIXTURE.length)),
      })
      upgradeCourses(opts())
      const reference = state()
      data = keep
      rmSync(ref, { recursive: true, force: true })
      expect(state()).toBe(reference)
      expect(copies()).toHaveLength(1)
    })
  }
})

describe("what holds the courses, and what does not", () => {
  /** A complete copy made in a throw at "copy renamed". */
  function copyAndKeep(): string {
    expect(() =>
      upgradeCourses(
        opts({
          stop: (p) => {
            if (p === "copy renamed") throw new Error("stop")
          },
        })
      )
    ).toThrow("stop")
    return join(data, "backups", copies()[0])
  }
  it("a complete copy holds", () => {
    const c = copyAndKeep()
    expect(holds(c, opts())).toEqual({ rows: [], folders: [] })
  })
  it("one changed value, one deleted row, one changed byte, one renamed file: each is not held", () => {
    const c = copyAndKeep()
    const db = new Database(join(c, "plato.db"))
    db.prepare("UPDATE answer_note SET text = text || 'x'").run()
    db.close()
    expect(holds(c, opts()).rows).toEqual(["answer_note"])
  })
  it("a deleted row is not held (the count and the set comparison both say it)", () => {
    const c = copyAndKeep()
    const db = new Database(join(c, "plato.db"))
    db.prepare(
      "DELETE FROM lesson_progress WHERE rowid = (SELECT min(rowid) FROM lesson_progress)"
    ).run()
    db.close()
    expect(holds(c, opts()).rows).toEqual(["lesson_progress"])
  })
  it("an extra row in the copy does not hold the database's rows by count alone", () => {
    const c = copyAndKeep()
    const db = new Database(join(c, "plato.db"))
    db.prepare("UPDATE draft SET key = key || 'x'").run()
    db.prepare(
      "INSERT INTO draft SELECT substr(key, 1, length(key) - 1), text, updated_at FROM draft"
    ).run()
    db.close()
    // Same count as the database has, plus one: both differ.
    expect(holds(c, opts()).rows).toContain("draft")
  })
  it("a changed byte, a missing file and a renamed file in a folder are not held; an extra file does not matter", () => {
    const c = copyAndKeep()
    const f = walk(join(c, "built"))[0]
    const original = readFileSync(f)
    writeFileSync(f, Buffer.concat([original, Buffer.from(" ")]))
    expect(holds(c, opts()).folders).toEqual(["built"])
    writeFileSync(f, original)
    expect(holds(c, opts()).folders).toEqual([])
    writeFileSync(join(c, "built", "extra.txt"), "x")
    expect(holds(c, opts()).folders).toEqual([])
    rmSync(f)
    expect(holds(c, opts()).folders).toEqual(["built"])
    writeFileSync(f + ".renamed", original)
    expect(holds(c, opts()).folders).toEqual(["built"])
  })
  it("a copy newer than the database holds nothing, and a missing copy database holds nothing", () => {
    const c = copyAndKeep()
    rmSync(join(c, "plato.db"))
    expect(holds(c, opts()).rows).toEqual(["plato.db"])
  })
  it("with a folder only in the copy, tablesNotHeld ignores a table with no rows", () => {
    const c = copyAndKeep()
    const db = new Database(join(c, "plato.db"))
    db.exec("DROP TABLE build_activity")
    db.close()
    // The fixture's build_activity has rows, so it is not held.
    expect(tablesNotHeld(join(data, "plato.db"), join(c, "plato.db"))).toEqual([
      "build_activity",
    ])
    expect(foldersNotHeld({ built: join(data, "built") }, c)).toEqual([])
  })
})

describe("nothing is removed when the copy cannot be made or does not read back", () => {
  const untouched = () => {
    expect(tables()).toEqual([...COURSE_TABLES, ...KEPT_TABLES].sort())
    for (const f of COURSE_FOLDERS) expect(existsSync(join(data, f))).toBe(true)
  }
  it("a database copy that fails: nothing migrated, dropped or removed", () => {
    expect(() =>
      upgradeCourses(
        opts({
          deps: {
            backupDb: () => {
              throw new Error("disk full")
            },
          },
        })
      )
    ).toThrow("disk full")
    untouched()
    expect(copies()).toEqual([])
  })
  it("a folder copy that fails: the same, and the next start clears the .tmp and makes a whole one", () => {
    expect(() =>
      upgradeCourses(
        opts({
          deps: {
            copyFolder: () => {
              throw new Error("no space")
            },
          },
        })
      )
    ).toThrow("no space")
    untouched()
    expect(tmps()).toHaveLength(1)
    upgradeCourses(opts())
    expect(tmps()).toEqual([])
    expect(copies()).toHaveLength(1)
    expect(tables()).not.toContain("build")
  })
  it("a copy that reads back different (one file changed) is refused", () => {
    expect(() =>
      upgradeCourses(
        opts({
          deps: {
            copyFolder: (src, dest) => {
              cpSync(src, dest, { recursive: true })
              const f = walk(dest)[0]
              if (f) writeFileSync(f, "changed")
            },
          },
        })
      )
    ).toThrow(/does not hold/)
    untouched()
    expect(copies()).toEqual([])
  })
  it("a database copy that lacks a row is refused", () => {
    expect(() =>
      upgradeCourses(
        opts({
          deps: {
            backupDb: (src, dest) => {
              cpSync(src, dest)
              const db = new Database(dest)
              db.prepare("DELETE FROM attempt").run()
              db.close()
            },
          },
        })
      )
    ).toThrow(/does not hold/)
    untouched()
  })
  it("an older complete copy that no longer holds today's rows does not allow the drop", () => {
    // A complete copy, then a row the copy lacks: the drop must be refused and a new copy made.
    expect(() =>
      upgradeCourses(
        opts({
          stop: (p) => {
            if (p === "copy renamed") throw new Error("stop")
          },
        })
      )
    ).toThrow("stop")
    const db = new Database(join(data, "plato.db"))
    db.prepare(
      "INSERT INTO draft (key, text, updated_at) VALUES ('new', 'typed after the copy', 1)"
    ).run()
    db.close()
    const r = upgradeCourses(opts({ now: () => NOW + 60_000 }))
    expect(r.copied).toBe("before-v2-20261220-100100")
    expect(r.refused).toEqual([])
    expect(
      tablesNotHeld(
        join(FIXTURE, "plato.db"),
        join(data, "backups", copies()[1], "plato.db")
      )
    ).toEqual([])
    const newer = join(data, "backups", copies()[0], "plato.db")
    expect(count("draft", newer)).toBe(2)
  })
})

/** How many migrations the program has: the database ends with all of them. */
const MIGRATIONS = (
  JSON.parse(
    readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")
  ) as { entries: unknown[] }
).entries.length

/** The migrations folder cut at `last` (an index), plus optional extra migrations. */
function journalFolder(last: number, extra: { sql: string }[] = []): string {
  const f = join(dir, `migrations-${last}-${extra.length}`)
  cpSync(migrationsFolder, f, { recursive: true })
  const file = join(f, "meta", "_journal.json")
  const j = JSON.parse(readFileSync(file, "utf8")) as {
    entries: {
      idx: number
      when: number
      tag: string
      version: string
      breakpoints: boolean
    }[]
  }
  j.entries = j.entries.filter((e) => e.idx <= last)
  const top = j.entries.at(-1)!
  extra.forEach((x, i) => {
    const tag = `${String(top.idx + 1 + i).padStart(4, "0")}_test_${i}`
    writeFileSync(join(f, `${tag}.sql`), x.sql)
    j.entries.push({
      ...top,
      idx: top.idx + 1 + i,
      when: top.when + 1000 * (i + 1),
      tag,
    })
  })
  writeFileSync(file, JSON.stringify(j))
  return f
}
const migrateWith = (folder: string) => (path: string) => {
  const db = openDb(path)
  try {
    migrate(db, folder)
  } finally {
    db.$client.close()
  }
}

describe("migrations that change course rows between the copy and the drop", () => {
  const killedAfterMigrate = (o: Options) =>
    expect(() =>
      upgradeCourses({
        ...o,
        stop: (p) => {
          if (p === "migrated") throw new Error("killed")
        },
      })
    ).toThrow("killed")

  it("a migration that adds a column to a course table and changes its values: no second copy, and v1.6 still reads the first", () => {
    const folder = journalFolder(12, [
      {
        sql: "ALTER TABLE `lesson_progress` ADD `note` text DEFAULT 'x' NOT NULL;--> statement-breakpoint\nUPDATE `lesson_progress` SET `updated_at` = `updated_at` + 1;",
      },
    ])
    const o = opts({ migrate: migrateWith(folder) })
    killedAfterMigrate(o)
    const [first] = copies()
    const bytes = sha(join(data, "backups", first, "plato.db"))
    expect(count("__drizzle_migrations")).toBe(14)
    expect(
      count("__drizzle_migrations", join(data, "backups", first, "plato.db"))
    ).toBe(12)
    const r = upgradeCourses(o)
    expect(r.copied).toBeNull()
    expect(copies()).toEqual([first])
    expect(r.dropped).toEqual(COURSE_TABLES)
    // v1.6 still reads the first: untouched bytes, and the old column set.
    expect(sha(join(data, "backups", first, "plato.db"))).toBe(bytes)
    const c = new Database(join(data, "backups", first, "plato.db"), {
      readonly: true,
    })
    expect(
      (
        c.prepare('PRAGMA table_info("lesson_progress")').all() as {
          name: string
        }[]
      ).map((x) => x.name)
    ).not.toContain("note")
    c.close()
  })
  it("the same with a restored backup from before v1.5, whose rows the older migrations change", () => {
    // A database at migration 0010 with an operator build, which 0011 deletes, and a
    // column 0011 drops.
    rmSync(join(data, "plato.db"))
    const old = journalFolder(10)
    migrateWith(old)(join(data, "plato.db"))
    const db = new Database(join(data, "plato.db"))
    db.exec(
      "INSERT INTO course_request (id, text, created_at) VALUES ('r1', 'old', 1)"
    )
    db.exec(`INSERT INTO build (id, seq, request_id, origin, state, stage, queue_order, target_kind, created_at, updated_at)
             VALUES ('op', 1, 'r1', 'operator', 'queued', 'key_questions', NULL, 'course', 1, 1)`)
    db.close()
    expect(tables()).toContain("course_request")
    const o = opts({ previous: null })
    killedAfterMigrate(o)
    const [first] = copies()
    expect(count("build", join(data, "backups", first, "plato.db"))).toBe(1)
    expect(count("build")).toBe(0)
    const r = upgradeCourses(o)
    expect(r.copied).toBeNull()
    expect(copies()).toEqual([first])
    expect(r.dropped).toEqual(COURSE_TABLES)
    expect(existsSync(join(data, "backups", first, "release.txt"))).toBe(false)
  })
  it("a copy migrated further than the database is not held (a newer program wrote it)", () => {
    const o = opts()
    killedAfterMigrate(o)
    const copy = join(data, "backups", copies()[0])
    const c = new Database(join(copy, "plato.db"))
    // One more row than the database holds, whatever its number is.
    for (let i = 0; i <= MIGRATIONS - 12; i++)
      c.exec(
        `INSERT INTO __drizzle_migrations (hash, created_at) SELECT 'later${i}', max(created_at) + 1 FROM __drizzle_migrations`
      )
    c.close()
    expect(holds(copy, o).rows).toEqual(["newer copy"])
  })
  it("a copy that lacks a row the migration did not remove is still not held, even through the duplicate", () => {
    const o = opts()
    killedAfterMigrate(o)
    const c = new Database(join(data, "backups", copies()[0], "plato.db"))
    c.prepare("DELETE FROM answer_note").run()
    c.close()
    expect(holds(join(data, "backups", copies()[0]), o).rows).toEqual([
      "answer_note",
    ])
  })
})

describe("backups and restores around the upgrade (T010)", () => {
  it("a daily backup of a v2 database succeeds and restores into v2", () => {
    upgradeCourses(opts())
    const backup = join(dir, "daily.db")
    backupDb(join(data, "plato.db"), backup)
    expect(tables(backup)).toContain("subject")
    const db = new Database(join(data, "plato.db"))
    db.exec(
      "INSERT INTO subject (id, name, created_at, last_worked_at) VALUES ('later', 'x', 1, 1)"
    )
    db.close()
    const staged = stageRestore(
      backup,
      join(data, "plato.db"),
      migrationsFolder
    )
    expect(existsSync(staged.staged)).toBe(true)
    expect(
      applyPendingRestore(join(data, "plato.db"), { migrationsFolder })?.status
    ).toBe("restored")
    // Reviews alone, which v3.3 makes.
    expect(count("subject")).toBe(1)
    for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
  })
  it("a v1.6 backup restores into v2 and is copied before its courses go; that copy names no release", () => {
    // The running v2 has no courses; the learner restores a v1.6 backup.
    upgradeCourses(opts({ previous: "abc123def456" }))
    const backup = join(dir, "v16-backup.db")
    cpSync(join(FIXTURE, "plato.db"), backup)
    // A backup with an answer the first copy does not hold.
    const b = new Database(backup)
    b.exec(
      "INSERT INTO draft (key, text, updated_at) VALUES ('from-backup', 'x', 1)"
    )
    b.close()
    const target = join(data, "plato.db")
    stageRestore(backup, target)
    expect(applyPendingRestore(target, { migrationsFolder })?.status).toBe(
      "restored"
    )
    expect(tables()).toContain("course_request")
    // The restored database has the courses back; built/ and the sources come with the backup's own folders.
    cpSync(join(FIXTURE, "built"), join(data, "built"), { recursive: true })
    const r = upgradeCourses(
      opts({ previous: null, now: () => NOW + 86_400_000 })
    )
    expect(r.copied).toBe("before-v2-20261221-100000")
    expect(existsSync(join(data, "backups", r.copied!, "release.txt"))).toBe(
      false
    )
    expect(copies()).toHaveLength(2)
    for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
    // The first copy still names its release.
    expect(releasesToKeep(join(data, "backups"))).toEqual(["abc123def456"])
  })
})

describe("a copy that stops holding after it was made", () => {
  const afterCopy = (change: (dbPath: string) => void) =>
    upgradeCourses(
      opts({
        migrate: (p) => {
          migrateFile(p)
          // Not the compare duplicate, which is migrated with the same function.
          if (p === join(data, "plato.db")) change(p)
        },
      })
    )
  it("a row written after the copy: no table is dropped and the folders stay (the copy does not hold the rows)", () => {
    const r = afterCopy((p) => {
      const db = new Database(p)
      db.prepare(
        "INSERT INTO draft (key, text, updated_at) VALUES ('late', 'x', 1)"
      ).run()
      db.close()
    })
    expect(r.dropped).toEqual([])
    expect(r.refused).toContain("draft")
    for (const t of COURSE_TABLES) expect(tables()).toContain(t)
    for (const f of COURSE_FOLDERS) expect(existsSync(join(data, f))).toBe(true)
  })
  it("a file written into one folder after the copy: that folder stays, the tables and the other folders go", () => {
    const r = afterCopy(() =>
      writeFileSync(join(data, "course-sources", "late.md"), "late")
    )
    expect(r.dropped).toEqual(COURSE_TABLES)
    expect(r.refused).toEqual(["course-sources"])
    expect(r.removed.sort()).toEqual(["builds", "built"])
    expect(existsSync(join(data, "course-sources", "late.md"))).toBe(true)
  })
  it("a database that is not whole after the drop (a kept row pointing at nothing) is not committed", () => {
    const db = new Database(join(data, "plato.db"))
    db.pragma("foreign_keys = OFF")
    db.exec("UPDATE chatgpt_connection SET active_registration_id = 'ghost'")
    db.close()
    expect(() => upgradeCourses(opts())).toThrow(/not whole/)
    for (const t of COURSE_TABLES) expect(tables()).toContain(t)
  })
})

describe("previousRelease", () => {
  let home: string
  const env = (extra = {}) => ({
    PLATO_MAC_HOME: home,
    PLATO_SERVICE: "1",
    ...extra,
  })
  const release = (name: string, last: string) => {
    mkdirSync(join(home, "releases", name, "lib/db/migrations/meta"), {
      recursive: true,
    })
    writeFileSync(
      join(home, "releases", name, "lib/db/migrations/meta/_journal.json"),
      JSON.stringify({ entries: [{ tag: "0000_a" }, { tag: last }] })
    )
  }
  beforeEach(() => {
    home = join(dir, "home")
    mkdirSync(home)
  })
  it("names the release when it is v1.6's shape", () => {
    release("aaa111", "0011_v1_5_retire_operator")
    writeFileSync(join(home, "previous"), "aaa111\n")
    expect(previousRelease(env())).toBe("aaa111")
  })
  it("answers none for a v2 release, a missing file, a missing release, a broken journal", () => {
    release("bbb222", "0012_v2_tutor")
    writeFileSync(join(home, "previous"), "bbb222\n")
    expect(previousRelease(env())).toBeNull()
    writeFileSync(join(home, "previous"), "nope\n")
    expect(previousRelease(env())).toBeNull()
    rmSync(join(home, "previous"))
    expect(previousRelease(env())).toBeNull()
    mkdirSync(join(home, "releases", "ccc333"), { recursive: true })
    writeFileSync(join(home, "previous"), "ccc333\n")
    expect(previousRelease(env())).toBeNull()
    mkdirSync(join(home, "releases", "ddd444/lib/db/migrations/meta"), {
      recursive: true,
    })
    writeFileSync(
      join(home, "releases/ddd444/lib/db/migrations/meta/_journal.json"),
      "{"
    )
    writeFileSync(join(home, "previous"), "ddd444\n")
    expect(previousRelease(env())).toBeNull()
  })
  it("reads nothing without PLATO_SERVICE=1 or PLATO_MAC_HOME, and refuses a name with a slash", () => {
    release("aaa111", "0011_v1_5_retire_operator")
    writeFileSync(join(home, "previous"), "aaa111\n")
    expect(previousRelease(env({ PLATO_SERVICE: undefined }))).toBeNull()
    expect(previousRelease(env({ PLATO_SERVICE: "0" }))).toBeNull()
    expect(previousRelease(env({ PLATO_MAC_HOME: undefined }))).toBeNull()
    writeFileSync(join(home, "previous"), "../releases/aaa111\n")
    expect(previousRelease(env())).toBeNull()
  })
})

describe("old copies", () => {
  const make = (name: string) =>
    mkdirSync(join(data, "backups", name), { recursive: true })
  it("keeps 30 learning days, removes 31, and never touches daily backups or other names", () => {
    make("before-v2-20261120-120000") // 30 days before 2026-12-20: stays
    make("before-v2-20261119-120000") // 31 days: goes
    make("plato-2026-10-01T00-00-00-000Z.db".replace(".db", ""))
    writeFileSync(
      join(data, "backups", "plato-2020-01-01T00-00-00-000Z.db"),
      "x"
    )
    writeFileSync(join(data, "backups", "notes.txt"), "x")
    const gone = removeOldCopies(join(data, "backups"), "2026-12-20")
    expect(gone).toEqual(["before-v2-20261119-120000"])
    expect(readdirSync(join(data, "backups")).sort()).toEqual([
      "before-v2-20261120-120000",
      "notes.txt",
      "plato-2020-01-01T00-00-00-000Z.db",
      "plato-2026-10-01T00-00-00-000Z",
    ])
  })
  it("counts a copy made before 04:00 in the day before", () => {
    expect(copyDay("before-v2-20261120-033000")).toBe("2026-11-19")
    expect(copyDay("before-v2-20261120-040000")).toBe("2026-11-20")
    expect(copyDay("before-v2-20261120-120000.tmp")).toBeNull()
    expect(copyDay("plato-2026-10-01T00-00-00-000Z")).toBeNull()
    make("before-v2-20261120-033000") // 2026-11-19 is 31 days before: goes
    expect(removeOldCopies(join(data, "backups"), "2026-12-20")).toEqual([
      "before-v2-20261120-033000",
    ])
  })
  it("removes a leftover .tmp only when nothing has changed in it for an hour", () => {
    make("before-v2-20261201-010101.tmp")
    expect(removeOldCopies(join(data, "backups"), "2026-12-20")).toEqual([])
    const old = new Date(Date.now() - 2 * 3600_000)
    utimesSync(join(data, "backups", "before-v2-20261201-010101.tmp"), old, old)
    expect(removeOldCopies(join(data, "backups"), "2026-12-20")).toEqual([
      "before-v2-20261201-010101.tmp",
    ])
  })
  it("names a copy by the clock in the zone", () => {
    expect(copyNameAt(Date.UTC(2026, 11, 20, 10, 0, 5), "UTC")).toBe(
      "before-v2-20261220-100005"
    )
    expect(copyNameAt(Date.UTC(2026, 11, 20, 10, 0, 5), "Asia/Shanghai")).toBe(
      "before-v2-20261220-180005"
    )
  })
})
