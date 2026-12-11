import "server-only"

import { join } from "node:path"

import { migrate as applyMigrations } from "drizzle-orm/better-sqlite3/migrator"

import { dbPath, getDb, type Db } from "./client"
import { builtContentRoot } from "../content/load"
import { applyPendingRestore } from "./files"

// Traced into the standalone output by next.config.ts. The standalone server
// runs with its own directory as the working directory.
export const migrationsFolder = join(process.cwd(), "lib/db/migrations")

/**
 * Applies pending migrations, then the schema edits SQL cannot make. The one
 * way to migrate: server start (instrumentation.ts), restore, the operator
 * scripts and the tests all come through here (v1.4 D1).
 */
export function migrate(
  db: Db = getDb(),
  folder: string = migrationsFolder
): void {
  applyMigrations(db, { migrationsFolder: folder })
  widenPauseReasonCheck(db)
}

/**
 * Migration 0010 adds the `learner` and `all` pause reasons, which only widen the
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
 * Does nothing when the table already allows `learner` and `all`, so it runs after
 * every migration. Returns whether it changed the table.
 */
export function widenPauseReasonCheck(db: Db): boolean {
  const sqlite = db.$client
  const row = sqlite
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'build'"
    )
    .get() as { sql: string } | undefined
  if (!row || row.sql.includes("'learner', 'all'")) return false
  const from = "'different_account', 'interrupted'"
  if (row.sql.split(from).length !== 2)
    throw new Error("The build table's pause reasons are not as 0010 expects")
  const to = "'different_account', 'interrupted', 'learner', 'all'"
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
    migrate()
  } catch (error) {
    console.error("Database migration failed at start-up:", error)
    process.exit(1)
  }
}
