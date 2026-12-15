import { accessSync, constants, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"

import Database from "better-sqlite3"

/** How long to wait for a server that is still exiting, in ms. */
const WAIT_MS = 2000

/**
 * The lock file of the database at `dbPath`: `plato.lock` beside `plato.db`
 * (v1.6 D1). A link to the folder leads to the same lock; a link to the
 * database file alone does not.
 */
export function lockPath(dbPath: string): string {
  return `${resolve(dbPath).replace(/\.db$/, "")}.lock`
}

/**
 * Takes the lock that lets one server use the database at `dbPath` (v1.6
 * FR-004): an exclusive SQLite transaction on an empty file, which the system
 * drops when the process ends, however it ends. Holds until the returned
 * connection closes. Throws `SQLITE_BUSY` if another process has it.
 *
 * Never open or copy the lock file in the process that holds it: closing any
 * other handle to it drops the lock (POSIX `fcntl`).
 */
export function takeLock(
  dbPath: string,
  waitMs: number = WAIT_MS
): Database.Database {
  const path = lockPath(dbPath)
  mkdirSync(dirname(path), { recursive: true })
  const lock = new Database(path, { timeout: waitMs })
  try {
    // SQLite opens a file it may not write read-only, where `BEGIN EXCLUSIVE`
    // succeeds without locking anything (D3).
    accessSync(path, constants.W_OK)
    lock.exec("BEGIN EXCLUSIVE")
  } catch (error) {
    lock.close()
    throw error
  }
  return lock
}

// Kept on globalThis: a connection that is garbage-collected closes, which
// would drop the lock.
const g = globalThis as { __platoLock?: Database.Database }

/**
 * Start-up (instrumentation.ts), before a staged restore and migrations: takes
 * the lock until the process ends, or exits having changed nothing.
 */
export function lockOrExit(dbPath: string): void {
  if (g.__platoLock) return
  try {
    g.__platoLock = takeLock(dbPath)
  } catch (error) {
    if ((error as { code?: string }).code === "SQLITE_BUSY")
      console.error(
        `Plato cannot start: another Plato is using the data at ${resolve(dbPath)}. Stop it first.`
      )
    else console.error(`Could not lock ${resolve(dbPath)} at start-up:`, error)
    process.exit(1)
  }
}
