// The copy and the removal of the courses (v2 plan: Upgrade; decisions D35 to
// D49). Plain Node and better-sqlite3 only, and no TypeScript-only runtime
// syntax, so tests, scripts under type stripping and a child process can all
// run it. Nothing calls it at start-up before T011.
//
// One rule decides everything: nothing of the courses is removed unless a
// complete copy holds it. A kill leaves what it leaves; the next call works
// out again from the disk what is left to do. There is no `finally` here but
// the ones that close a handle (D36).

import { createHash } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join, relative } from "node:path"

import Database from "better-sqlite3"

import { backupDb } from "../db/files.ts"

/** The course tables, in the order they are dropped: what refers to another first (D39). */
export const COURSE_TABLES = [
  "build_activity",
  "build_notice",
  "build_stage",
  "build_step",
  "build",
  "course_request",
  "lesson_progress",
  "guess_answer",
  "attempt",
  "concept_schedule",
  "answer_note",
  "draft",
  "session",
  "shown_up_day",
]
/** What stays of v1.6's database (D39). */
export const KEPT_TABLES = [
  "settings",
  "chatgpt_registration",
  "chatgpt_connection",
  "__drizzle_migrations",
]
/** The tables the migrations after 0011 make (D39). */
export const V2_TABLES = [
  "subject",
  "point",
  "lesson",
  "turn",
  "lookup",
  "entry",
  "picture",
  "review",
  "lesson_note",
  "source",
  "tutor_memory",
]
/** The folders of the courses, beside the database (plan: Upgrade). */
export const COURSE_FOLDERS = ["built", "course-sources", "builds"]
/** The last migration of v1.6, and of any release that reads the same data (D41). */
export const V16_LAST_TAG = "0011_v1_5_retire_operator"
export const COPY_PREFIX = "before-v2-"
export const RELEASE_FILE = "release.txt"
/** A copy is kept this many learning days (D43). */
export const KEEP_COPY_DAYS = 30
/** A `.tmp` nothing has changed in for this long is a leftover (D43). */
export const STALE_MS = 60 * 60 * 1000

export type StopPoint =
  | "start"
  | "tmp cleared"
  | "db copied"
  | "folder copied"
  | "copy checked"
  | "compare copy made"
  | "copy renamed"
  | "migrated"
  | "table dropped"
  | "tables committed"
  | "folder removed"
  | "end"

export interface Deps {
  /** Writes a copy of the database; throws when it cannot (D44). */
  backupDb: (src: string, dest: string) => void
  /** Copies a folder with all its files (D44). */
  copyFolder: (src: string, dest: string) => void
}

export interface Options {
  /** The folder with `plato.db`, the three course folders and `backups/`. */
  dataDir: string
  /** The database's file name, when it is not `plato.db` (`PLATO_DB_PATH`; v2 D132). */
  dbFile?: string
  /** Where `built/` is, when it is not `<dataDir>/built` (`PLATO_BUILT_DIR`). */
  builtDir?: string
  /** The v1.6 release `previous` names, or null (see `previousRelease`). */
  previous: string | null
  now: () => number
  /** The learning zone, for the copy's name. */
  zone?: string
  /** Applies the migrations to the database file at that path, as at every start. */
  migrate: (dbPath: string) => void
  /** Called at each named point; a test throws from it to be a kill (D36). */
  stop?: (point: StopPoint) => void
  deps?: Partial<Deps>
}

export interface Report {
  /** The name of the copy made by this call, or null. */
  copied: string | null
  dropped: string[]
  removed: string[]
  /** Tables of the database that no list names; they are left alone. */
  unknown: string[]
  /** What was not removed because no complete copy holds it. */
  refused: string[]
}

const defaultDeps: Deps = {
  backupDb: (src, dest) => void backupDb(src, dest),
  copyFolder: (src, dest) => cpSync(src, dest, { recursive: true }),
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`

/** `name` (the whole path) of every file under `dir`, sorted. */
function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
}

const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex")

function tablesOf(db: Database.Database, schema = "main"): string[] {
  return db
    .prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table'`)
    .pluck()
    .all() as string[]
}

function countOf(db: Database.Database, table: string, schema = "main") {
  return db
    .prepare(`SELECT count(*) FROM ${schema}.${q(table)}`)
    .pluck()
    .get() as number
}

/** How many migrations the database file has had applied. */
export function migrationCount(path: string): number {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    return tablesOf(db).includes("__drizzle_migrations")
      ? countOf(db, "__drizzle_migrations")
      : 0
  } finally {
    db.close()
  }
}

/**
 * The course tables of `dbPath` whose rows `copyDbPath` does not hold: with
 * the same migration, every row (`EXCEPT`) and the same number of rows
 * (D37). A table the copy lacks holds nothing; an empty one is held by all.
 */
export function tablesNotHeld(dbPath: string, copyDbPath: string): string[] {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    db.prepare("ATTACH DATABASE ? AS c").run(copyDbPath)
    const there = new Set(tablesOf(db, "c"))
    const missing: string[] = []
    for (const t of COURSE_TABLES) {
      if (!tablesOf(db).includes(t)) continue
      const rows = countOf(db, t)
      if (rows === 0) continue
      if (!there.has(t)) {
        missing.push(t)
        continue
      }
      try {
        const extra = db
          .prepare(
            `SELECT count(*) FROM (SELECT * FROM main.${q(t)} EXCEPT SELECT * FROM c.${q(t)})`
          )
          .pluck()
          .get() as number
        if (extra > 0 || countOf(db, t, "c") !== rows) missing.push(t)
      } catch {
        // Other columns: not the same rows.
        missing.push(t)
      }
    }
    return missing
  } finally {
    db.close()
  }
}

/** The folders of `dataDir` (or `builtDir`) with a file the copy lacks or has changed. */
export function foldersNotHeld(
  folders: Record<string, string>,
  copyDir: string
): string[] {
  const out: string[] = []
  for (const [name, dir] of Object.entries(folders)) {
    const files = walk(dir)
    if (files.length === 0) continue
    const base = join(copyDir, name)
    const bad = files.some((f) => {
      const there = join(base, relative(dir, f))
      return !existsSync(there) || sha(there) !== sha(f)
    })
    if (bad) out.push(name)
  }
  return out
}

function foldersOf(o: Options): Record<string, string> {
  return {
    built: o.builtDir ?? join(o.dataDir, "built"),
    "course-sources": join(o.dataDir, "course-sources"),
    builds: join(o.dataDir, "builds"),
  }
}

/** `before-v2-YYYYMMDD-HHMMSS` of `at` in `zone`. */
export function copyNameAt(at: number, zone = "UTC"): string {
  const p: Record<string, string> = {}
  for (const x of new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at))
    p[x.type] = x.value
  return `${COPY_PREFIX}${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`
}

const COPY_NAME = /^before-v2-(\d{4})(\d{2})(\d{2})-(\d{2})\d{4}$/

/** The complete copies in `backupsDir`, newest name first. */
export function copiesIn(backupsDir: string): string[] {
  if (!existsSync(backupsDir)) return []
  return readdirSync(backupsDir)
    .filter((n) => COPY_NAME.test(n))
    .sort()
    .reverse()
}

/**
 * Whether the copy at `copyDir` holds every course row and file of the
 * database and folders (D37, D38). A copy with fewer migrations than the
 * database is compared through a duplicate, migrated to the same point; the
 * duplicate is left by a kill and removed at the next start.
 */
export function holds(
  copyDir: string,
  o: Options,
  stop: (p: StopPoint) => void = () => {}
): { rows: string[]; folders: string[] } {
  const dbPath = join(o.dataDir, o.dbFile ?? "plato.db")
  const copyDb = join(copyDir, "plato.db")
  const folders = foldersNotHeld(foldersOf(o), copyDir)
  if (!existsSync(copyDb)) return { rows: ["plato.db"], folders }
  if (!existsSync(dbPath)) return { rows: [], folders }
  const have = migrationCount(dbPath)
  const had = migrationCount(copyDb)
  if (had > have) return { rows: ["newer copy"], folders }
  if (had === have) return { rows: tablesNotHeld(dbPath, copyDb), folders }
  const duplicate = `${copyDir}.compare.tmp`
  rmSync(duplicate, { recursive: true, force: true })
  mkdirSync(duplicate)
  cpSync(copyDb, join(duplicate, "plato.db"))
  o.migrate(join(duplicate, "plato.db"))
  stop("compare copy made")
  const rows = tablesNotHeld(dbPath, join(duplicate, "plato.db"))
  rmSync(duplicate, { recursive: true, force: true })
  return { rows, folders }
}

function anyCourseData(o: Options): { rows: boolean; files: boolean } {
  const dbPath = join(o.dataDir, o.dbFile ?? "plato.db")
  let rows = false
  let v16 = false
  if (existsSync(dbPath)) {
    const db = new Database(dbPath, { readonly: true, fileMustExist: true })
    try {
      const there = tablesOf(db)
      rows = COURSE_TABLES.some((t) => there.includes(t) && countOf(db, t) > 0)
      v16 = COURSE_TABLES.some((t) => there.includes(t))
    } finally {
      db.close()
    }
  }
  // The folders are v1.6's only where this database is: it still has the
  // course tables, or an earlier run of this upgrade began (a copy beside it,
  // for a kill after the tables went). Folders of those names beside any other
  // database (a shared folder, a test's) are not Plato's to copy or remove.
  const began = copiesIn(join(o.dataDir, "backups")).length > 0
  const files =
    (v16 || began) &&
    Object.values(foldersOf(o)).some((d) => walk(d).length > 0)
  return { rows, files }
}

/**
 * The plan's steps 1 to 5: copy if no complete copy holds the courses,
 * migrate, drop the course tables in one transaction, remove the folders.
 * Throws when the copy cannot be made or does not read back the same:
 * nothing is migrated, dropped or removed then (D44).
 */
export function upgradeCourses(o: Options): Report {
  const stop = o.stop ?? (() => {})
  const deps: Deps = { ...defaultDeps, ...o.deps }
  const dbPath = join(o.dataDir, o.dbFile ?? "plato.db")
  const backups = join(o.dataDir, "backups")
  const report: Report = {
    copied: null,
    dropped: [],
    removed: [],
    unknown: [],
    refused: [],
  }
  stop("start")
  // What a kill left: a copy being written, a compare duplicate.
  if (existsSync(backups))
    for (const n of readdirSync(backups))
      if (n.startsWith(COPY_PREFIX) && n.endsWith(".tmp"))
        rmSync(join(backups, n), { recursive: true, force: true })
  stop("tmp cleared")

  // 1. Copy, if some course row or file is in no complete copy.
  const data = anyCourseData(o)
  /** What each complete copy, newest first, does not hold. */
  const heldBy = () =>
    copiesIn(backups).map((name) => ({
      name,
      ...holds(join(backups, name), o, stop),
    }))
  const complete = (h: { rows: string[]; folders: string[] }) =>
    h.rows.length === 0 && h.folders.length === 0
  if ((data.rows || data.files) && !heldBy().some(complete)) {
    const name = copyNameAt(o.now(), o.zone)
    const tmp = join(backups, `${name}.tmp`)
    mkdirSync(tmp, { recursive: true })
    deps.backupDb(dbPath, join(tmp, "plato.db"))
    stop("db copied")
    for (const [folder, dir] of Object.entries(foldersOf(o))) {
      if (existsSync(dir)) deps.copyFolder(dir, join(tmp, folder))
      stop("folder copied")
    }
    if (o.previous) writeFileSync(join(tmp, RELEASE_FILE), `${o.previous}\n`)
    const h = holds(tmp, o, stop)
    if (!complete(h))
      throw new Error(
        `The copy does not hold ${[...h.rows, ...h.folders].join(", ")}`
      )
    stop("copy checked")
    renameSync(tmp, join(backups, name))
    stop("copy renamed")
    report.copied = name
  }

  // 2. Migrate, as at every start.
  // A new install has no database yet: migrating makes it, with no course
  // data to copy, and the next step drops the course tables the old
  // migrations made.
  o.migrate(dbPath)
  stop("migrated")

  // 4. Drop the course tables, in one transaction, if a complete copy holds them.
  // The rows and each folder need only a copy that holds them; a file added
  // after the copy was made blocks that folder, not the tables.
  const held = heldBy()
  const rowsHeld = held.some((h) => h.rows.length === 0)
  if (existsSync(dbPath)) {
    const db = new Database(dbPath, { fileMustExist: true })
    try {
      const there = tablesOf(db)
      const known = new Set([...COURSE_TABLES, ...KEPT_TABLES, ...V2_TABLES])
      report.unknown = there.filter(
        (t) => !known.has(t) && !t.startsWith("sqlite_")
      )
      const present = COURSE_TABLES.filter((t) => there.includes(t))
      const withRows = present.filter((t) => countOf(db, t) > 0)
      if (withRows.length > 0 && !rowsHeld) {
        report.refused.push(...withRows)
      } else if (present.length > 0) {
        db.pragma("foreign_keys = ON")
        db.exec("BEGIN IMMEDIATE")
        for (const t of present) {
          db.exec(`DROP TABLE ${q(t)}`)
          report.dropped.push(t)
          stop("table dropped")
        }
        const bad = db.pragma("foreign_key_check") as unknown[]
        const integrity = db.pragma("integrity_check", { simple: true })
        if (bad.length > 0 || integrity !== "ok") {
          db.exec("ROLLBACK")
          report.dropped = []
          throw new Error("The database is not whole after the drop")
        }
        db.exec("COMMIT")
        stop("tables committed")
      }
    } finally {
      if (db.inTransaction) db.exec("ROLLBACK")
      db.close()
    }
  }

  // 5. Remove the folders, each if a complete copy holds its files.
  for (const [folder, dir] of Object.entries(foldersOf(o))) {
    const files = walk(dir)
    if (!existsSync(dir)) continue
    if (files.length > 0) {
      const ok = held.some(
        (h) => !h.folders.includes(folder) && h.rows.length === 0
      )
      if (!ok) {
        report.refused.push(folder)
        continue
      }
      for (const f of files) {
        rmSync(f)
        stop("folder removed")
      }
    }
    rmSync(dir, { recursive: true, force: true })
    report.removed.push(folder)
    stop("folder removed")
  }
  stop("end")
  return report
}

/**
 * The v1.6 release `previous` names, or null (D41): where the launcher runs
 * the service (`PLATO_SERVICE=1`, `PLATO_MAC_HOME`), its `previous` file, and
 * a release whose journal ends at v1.6's last migration, which reads the
 * same data. A missing file, release or journal answers null.
 */
export function previousRelease(
  env: Record<string, string | undefined> = process.env
): string | null {
  const home = env.PLATO_MAC_HOME
  if (env.PLATO_SERVICE !== "1" || !home) return null
  try {
    const name = readFileSync(join(home, "previous"), "utf8").trim()
    if (!name || /[\\/]/.test(name)) return null
    const journal = JSON.parse(
      readFileSync(
        join(home, "releases", name, "lib/db/migrations/meta/_journal.json"),
        "utf8"
      )
    ) as { entries: { tag: string }[] }
    return journal.entries.at(-1)?.tag === V16_LAST_TAG ? name : null
  } catch {
    return null
  }
}

/** The releases the copies in `backupsDir` name, which `mac:upgrade` keeps (D42). */
export function releasesToKeep(backupsDir: string): string[] {
  return copiesIn(backupsDir).flatMap((c) => {
    const f = join(backupsDir, c, RELEASE_FILE)
    if (!existsSync(f)) return []
    const name = readFileSync(f, "utf8").trim()
    // A name is one folder of `releases/`, never a path (D168).
    return name && !/[\\/]/.test(name) ? [name] : []
  })
}

/** The learning day a copy was made in, from its name (a day starts at 04:00). */
export function copyDay(name: string): string | null {
  const m = COPY_NAME.exec(name)
  if (!m) return null
  const day = `${m[1]}-${m[2]}-${m[3]}`
  if (Number(m[4]) >= 4) return day
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10)
}

/**
 * Removes the copies of more than `KEEP_COPY_DAYS` learning days before
 * `today` (30 stays, 31 goes), and a leftover `.tmp` nothing has changed in
 * for an hour. Daily backups are not touched (D43).
 */
export function removeOldCopies(
  backupsDir: string,
  today: string,
  realNow: number = Date.now()
): string[] {
  if (!existsSync(backupsDir)) return []
  const oldest = new Date(
    Date.parse(`${today}T00:00:00Z`) - KEEP_COPY_DAYS * 86_400_000
  )
    .toISOString()
    .slice(0, 10)
  const removed: string[] = []
  for (const n of readdirSync(backupsDir)) {
    const p = join(backupsDir, n)
    const day = copyDay(n)
    const stale =
      n.startsWith(COPY_PREFIX) &&
      n.endsWith(".tmp") &&
      realNow - statSync(p).mtimeMs > STALE_MS
    if ((day !== null && day < oldest) || stale) {
      rmSync(p, { recursive: true, force: true })
      removed.push(n)
    }
  }
  return removed
}
