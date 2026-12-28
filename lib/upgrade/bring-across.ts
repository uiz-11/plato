// The one-time copy of a subject learned on a test copy into the learner's
// upgraded Plato (v2 T013, decisions D162 to D167). Plain Node and
// better-sqlite3 only, as courses.ts, so the script and a child process in the
// tests can run it under type stripping. Messages name tables and checks only,
// never a row's content (D167).

import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"

import Database from "better-sqlite3"

import { backupDb } from "../db/files.ts"
import { lockPath, takeLock } from "../db/lock.ts"
import { V2_TABLES } from "./courses.ts"

/** Where a test may stop the copy: kill it, or throw (D166). */
export type BringStop = "locked" | "backed up" | "copied" | "checked"

export interface BringOptions {
  /** The test copy's database. It is only read. */
  from: string
  /** The learner's database. */
  to: string
  now?: Date
  /** How long to wait for each lock, in ms (tests shorten it). */
  lockWaitMs?: number
  /** Tests only: called at each stop point, with the table for "copied". */
  stop?: (point: BringStop, table?: string) => void
  /** Tests only: changes the copy inside the transaction, before the checks. */
  afterCopy?: (db: Database.Database) => void
  /** Tests only: the order the tables are copied in, a permutation of `V2_TABLES`. */
  order?: readonly string[]
  /** Tests only: replaces the reading of `integrity_check`, which a good file never fails. */
  integrity?: (db: Database.Database) => unknown
}

export interface BringResult {
  backup: string
  rows: Record<string, number>
}

/** Thrown when a gate refuses (D163): nothing was written. */
export class Refused extends Error {}

const MEMORY = "tutor_memory"
const MEMORY_KINDS = "learner,notes"

function count(db: Database.Database, table: string): number {
  return (
    db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }
  ).n
}

// `id` of drizzle's table is `SERIAL`, which SQLite leaves null: order by the
// other two columns.
function migrations(db: Database.Database, schema: string): string {
  return JSON.stringify(
    db
      .prepare(
        `SELECT hash, created_at FROM ${schema}.__drizzle_migrations ORDER BY created_at, hash`
      )
      .all()
  )
}

/** The table's columns in order, as a quoted list for INSERT and SELECT. */
function columns(db: Database.Database, schema: string, table: string): string {
  return (
    db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as {
      name: string
    }[]
  )
    .map((c) => `"${c.name}"`)
    .join(", ")
}

function tableSql(db: Database.Database, schema: string, table: string) {
  return (
    db
      .prepare(
        `SELECT sql FROM ${schema}.sqlite_master WHERE type = 'table' AND name = ?`
      )
      .get(table) as { sql: string } | undefined
  )?.sql
}

/** The name of the backup of the learner's database (D164). */
export function bringBackupPath(to: string, now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-")
  return join(dirname(to), "backups", `before-bring-across-${stamp}.db`)
}

/**
 * Copies every `V2_TABLES` row of `from` into `to`, after the gates of D163
 * and a backup of `to` (D164), in one transaction checked before it commits
 * (D165). Throws `Refused` before anything is written, or an Error after a
 * rollback; either way `to` is as it was.
 */
export function bringAcross(options: BringOptions): BringResult {
  for (const path of [options.from, options.to])
    if (!existsSync(path)) throw new Refused(`No database at ${path}`)
  // Real paths, so a link or another spelling of one file is the same file.
  const from = realpathSync(options.from)
  const to = realpathSync(options.to)
  const stop = options.stop ?? (() => {})
  if (from === to) throw new Refused("The two databases are the same file")
  const locks: Database.Database[] = []
  const tmp = mkdtempSync(join(tmpdir(), "plato-bring-"))
  let db: Database.Database | null = null
  try {
    // Plato takes its lock beside the path it was given, and a link to the
    // database file alone has a lock of its own (v1.6 D1): take the lock beside
    // the path as given and beside the real path.
    const lockFor = new Map<string, string>()
    for (const [given, real] of [
      [options.from, from],
      [options.to, to],
    ])
      for (const path of [resolve(given), real])
        // Keyed by the lock file's real folder: two spellings of one folder
        // are one lock, and taking it twice would wait on ourselves.
        lockFor.set(
          join(realpathSync(dirname(lockPath(path))), basename(lockPath(path))),
          path
        )
    for (const path of lockFor.values()) {
      try {
        locks.push(takeLock(path, options.lockWaitMs))
      } catch (error) {
        if ((error as { code?: string }).code === "SQLITE_BUSY")
          throw new Refused(`Plato is running on ${path}: stop it first`)
        throw error
      }
    }
    stop("locked")

    // A consistent copy of the source, with its WAL, read from here on (D164).
    const source = join(tmp, "from.db")
    backupDb(from, source)

    db = new Database(to, { fileMustExist: true })
    db.pragma("busy_timeout = 5000")
    // Set outside the transaction: inside one, SQLite ignores it.
    db.pragma("foreign_keys = ON")
    db.prepare("ATTACH DATABASE ? AS src").run(source)

    if (migrations(db, "main") !== migrations(db, "src"))
      throw new Refused(
        "The two databases are not at the same release (their migrations differ)"
      )
    for (const table of V2_TABLES)
      if (tableSql(db, "main", table) !== tableSql(db, "src", table))
        throw new Refused(`The two databases define ${table} differently`)
    // Every database has the subject and the chat of Reviews from its
    // migration on (v3.3 D1): they are nobody's data.
    const own = (table: string) =>
      table === "subject" || table === "lesson" ? " WHERE id <> 'reviews'" : ""
    for (const table of V2_TABLES) {
      if (table === MEMORY) continue
      if (count(db, `main.${table}${own(table)}`) > 0)
        throw new Refused(`The learner's ${table} already has rows`)
    }
    for (const schema of ["main", "src"]) {
      const kinds = (
        db
          .prepare(`SELECT kind FROM ${schema}.${MEMORY} ORDER BY kind`)
          .all() as { kind: string }[]
      )
        .map((r) => r.kind)
        .join(",")
      if (kinds !== MEMORY_KINDS)
        throw new Refused(
          `${schema === "main" ? "The learner's" : "The test copy's"} ${MEMORY} does not have its two rows`
        )
    }
    const memory = db
      .prepare(
        `SELECT kind FROM main.${MEMORY} WHERE text <> '' OR tutor_lines <> '[]' ORDER BY kind`
      )
      .all() as { kind: string }[]
    if (memory.length > 0)
      throw new Refused(
        `The learner's memory is not empty: ${memory.map((m) => m.kind).join(", ")}`
      )
    if (count(db, `src.subject${own("subject")}`) === 0)
      throw new Refused("The test copy has no subject")

    // A backup that cannot be written stops here, before any write (D164).
    const backup = bringBackupPath(to, options.now ?? new Date())
    backupDb(to, backup)
    stop("backed up")

    const order = options.order ?? V2_TABLES
    if ([...order].sort().join() !== [...V2_TABLES].sort().join())
      throw new Error("The order must hold each V2_TABLES table once")
    const rows: Record<string, number> = {}
    db.exec("BEGIN IMMEDIATE")
    try {
      db.pragma("defer_foreign_keys = ON")
      // The source's Reviews takes the place of the learner's empty one.
      db.exec("DELETE FROM main.subject WHERE id = 'reviews'")
      for (const table of order) {
        if (table === MEMORY)
          db.exec(
            `UPDATE main.${MEMORY} SET ` +
              ["text", "tutor_lines", "updated_at"]
                .map(
                  (c) =>
                    `${c} = (SELECT s.${c} FROM src.${MEMORY} s WHERE s.kind = main.${MEMORY}.kind)`
                )
                .join(", ")
          )
        // Named columns, never `SELECT *`: SQLite copies a whole table
        // with `SELECT *` by its transfer shortcut, which leaves the deferred
        // key count of a parent table added after its children unpaid, so
        // COMMIT fails; and the names, not positions, line the columns up.
        else {
          const cols = columns(db, "main", table)
          db.exec(
            `INSERT INTO main.${table} (${cols}) SELECT ${cols} FROM src.${table}`
          )
        }
        stop("copied", table)
      }
      options.afterCopy?.(db)
      for (const table of V2_TABLES) {
        const n = count(db, `main.${table}`)
        if (n !== count(db, `src.${table}`))
          throw new Error(`Check failed: ${table} has a different row count`)
        // Every table has a primary key, so with equal counts one direction
        // of EXCEPT being empty means the two are the same rows.
        if (
          count(
            db,
            `(SELECT ${columns(db, "main", table)} FROM src.${table} EXCEPT SELECT ${columns(db, "main", table)} FROM main.${table})`
          ) > 0
        )
          throw new Error(`Check failed: ${table} differs from the test copy`)
        rows[table] = n
      }
      // The copied tables only: a row of a table this never touches must not
      // stop the copy.
      for (const table of V2_TABLES)
        if (
          (db.pragma(`main.foreign_key_check(${table})`) as unknown[]).length >
          0
        )
          throw new Error(`Check failed: foreign_key_check of ${table}`)
      const integrity = options.integrity
        ? options.integrity(db)
        : db.pragma("main.integrity_check", { simple: true })
      if (integrity !== "ok") throw new Error("Check failed: integrity_check")
      stop("checked")
      db.exec("COMMIT")
    } catch (error) {
      if (db.inTransaction) db.exec("ROLLBACK")
      throw error
    }
    return { backup, rows }
  } finally {
    db?.close()
    for (const lock of locks) lock.close()
    rmSync(tmp, { recursive: true, force: true })
  }
}
