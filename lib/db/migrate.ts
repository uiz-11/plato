import "server-only"

import { basename, dirname, join, resolve } from "node:path"

import { migrate as applyMigrations } from "drizzle-orm/better-sqlite3/migrator"

import { dbPath, getDb, openDb, type Db } from "./client"
import { now, timeZone } from "../clock"
import { builtContentRoot } from "./files"
import {
  previousRelease,
  upgradeCourses,
  type StopPoint,
} from "../upgrade/courses"
import type { RemovalStop } from "../upgrade/to-v3"
import { applyPendingRestore } from "./files"

// Traced into the standalone output by next.config.ts. The standalone server
// runs with its own directory as the working directory.
export const migrationsFolder = join(process.cwd(), "lib/db/migrations")

/**
 * Applies pending migrations, then the schema edits SQL cannot make. The one
 * way to migrate: server start (instrumentation.ts), restore, the scripts
 * and the tests all come through here (v1.4 D17).
 */
export function migrate(
  db: Db = getDb(),
  folder: string = migrationsFolder
): void {
  applyMigrations(db, { migrationsFolder: folder })
  widenPauseReasonCheck(db)
}

/**
 * Migration 0010 adds the `learner` pause reason, which only widens the
 * `build_pause_reason` CHECK. drizzle-kit would rebuild `build` for that, and
 * inside the migrator's transaction a rebuild deletes every build's stages,
 * steps, activity and notices (v1.2 D14). So the stored table definition is
 * edited in place, as the SQLite ALTER TABLE documentation describes for a
 * change that leaves the file format as it is: in one transaction, read
 * `schema_version`, edit `sqlite_master` under `writable_schema`, write
 * `schema_version + 1`, turn `writable_schema` off. Without the new version
 * another connection keeps the old definition. better-sqlite3 refuses all
 * of it unless `unsafeMode` is on, so it is on for this call only.
 *
 * Does nothing when the table already allows `learner`, so it runs after
 * every migration. Returns whether it changed the table.
 */
export function widenPauseReasonCheck(db: Db): boolean {
  const sqlite = db.$client
  const row = sqlite
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'build'"
    )
    .get() as { sql: string } | undefined
  if (!row || row.sql.includes("'learner'")) return false
  const from = "'different_account', 'interrupted'"
  if (row.sql.split(from).length !== 2)
    throw new Error("The build table's pause reasons are not as 0010 expects")
  const to = "'different_account', 'interrupted', 'learner'"
  sqlite.unsafeMode(true)
  try {
    sqlite
      .transaction(() => {
        const version = sqlite.pragma("schema_version", {
          simple: true,
        }) as number
        sqlite.pragma("writable_schema = ON")
        sqlite
          .prepare(
            "UPDATE sqlite_master SET sql = replace(sql, ?, ?) WHERE type = 'table' AND name = 'build'"
          )
          .run(from, to)
        sqlite.pragma(`schema_version = ${version + 1}`)
        sqlite.pragma("writable_schema = OFF")
      })
      .immediate()
  } finally {
    sqlite.pragma("writable_schema = OFF")
    sqlite.unsafeMode(false)
  }
  return true
}

/**
 * Start-up: swaps in a restore staged by `db:restore` (§12.2), then applies
 * migrations, so a backup from an older build is brought up to date. Next logs
 * a failed `register()` and then serves 500s, so exit instead: the failure is
 * loud and the host's restart policy applies.
 */
export function migrateOrExit(): void {
  try {
    const path = dbPath()
    const restored = applyPendingRestore(path, {
      migrationsFolder,
      builtDir: builtContentRoot(),
    })
    if (restored?.status === "rejected")
      console.error(
        `Did not restore the staged database: ${restored.reason}. It is now ${restored.movedTo}; starting with the current database.`
      )
    else if (restored?.status === "expired")
      console.warn(
        `Warning: ignored a restore staged more than an hour ago; it is now ${restored.movedTo}. Stage it again with db:restore and restart.`
      )
    else if (restored)
      console.log(
        `Restored the database from ${path}.restore` +
          (restored.builtPrevious
            ? `; the previous built catalog is at ${restored.builtPrevious}`
            : "") +
          (restored.sourcesPrevious
            ? `; the previous source stores are at ${restored.sourcesPrevious}`
            : "") +
          (restored.previous
            ? `; the previous database is at ${restored.previous}`
            : "") +
          (restored.previousError
            ? `, as it was: it could not be checkpointed (${restored.previousError})`
            : "") +
          ` (${restored.info.requests} requests, ${restored.info.attempts} attempts` +
          (restored.courses != null
            ? `, ${restored.courses} built courses`
            : "") +
          ")."
      )
  } catch (error) {
    console.error("Database restore failed at start-up:", error)
    process.exit(1)
  }
  try {
    // The courses of v1.6 are copied, the migrations run, and the courses
    // go, in this order and only when a complete copy holds them (v2 plan:
    // Upgrade; D132).
    const report = upgradeCourses({
      dataDir: dirname(resolve(dbPath())),
      dbFile: basename(dbPath()),
      builtDir: builtContentRoot(),
      previous: previousRelease(),
      now,
      zone: timeZone(),
      migrate: migrateFile,
      stop: killAt(),
    })
    if (report.copied)
      console.log(`Copied the courses to backups/${report.copied}.`)
    if (report.refused.length)
      console.warn(
        `Kept, as no complete copy holds them: ${report.refused.join(", ")}.`
      )
    if (report.unknown.length)
      console.warn(
        `Tables on no list, left alone: ${report.unknown.join(", ")}.`
      )
  } catch (error) {
    console.error("The upgrade or the migration failed at start-up:", error)
    process.exit(1)
  }
}

const STOP_POINTS: string[] = [
  "start",
  "tmp cleared",
  "db copied",
  "folder copied",
  "copy checked",
  "compare copy made",
  "copy renamed",
  "migrated",
  "table dropped",
  "tables committed",
  "folder removed",
  "end",
  "rows deleted",
  "rows gone",
  "tidied",
  "sign-in file gone",
  "removed",
] satisfies (StopPoint | RemovalStop)[]

/** Applies the migrations to the database file at `path`, with its own connection. */
function migrateFile(path: string): void {
  const db = openDb(path)
  try {
    migrate(db)
  } finally {
    db.$client.close()
  }
}

/**
 * A test's kill (v2 D138): `PLATO_UPGRADE_STOP` is a point of the upgrade, or
 * `<point>:<n>` for the nth time it is reached, and the process kills itself
 * there, so that no `finally` runs. Read only with test hooks on.
 */
export function killAt(
  env: Record<string, string | undefined> = process.env,
  kill: () => void = () => process.kill(process.pid, "SIGKILL")
): ((point: StopPoint | RemovalStop) => void) | undefined {
  if (env.PLATO_TEST_HOOKS !== "1" || !env.PLATO_UPGRADE_STOP) return undefined
  const [point, n] = env.PLATO_UPGRADE_STOP.split(":")
  let left = Number(n ?? 1)
  // A misspelled point would never fire, and the test that set it would pass
  // without a kill.
  if (!STOP_POINTS.includes(point) || !Number.isInteger(left) || left < 1)
    throw new Error(
      `PLATO_UPGRADE_STOP is not a stop point: ${env.PLATO_UPGRADE_STOP}`
    )
  return (at) => {
    if (at === point && --left === 0) kill()
  }
}
