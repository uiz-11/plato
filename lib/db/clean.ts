// Leaving nothing of deleted rows in the files (v2.3 plan: Leaving nothing in
// the file; decisions D8 to D11): `VACUUM` rewrites the database from its live
// rows, then the checkpoint writes the log into it and empties the log.

import { existsSync, statSync } from "node:fs"

import Database from "better-sqlite3"

type Sqlite = Database.Database

/** How long the clean-up after a delete keeps trying a busy step (D9). */
export const CLEAN_TRY_MS = 5000
const RETRY_MS = 100
const BACKUP_WAIT_MS = 1000

const g = globalThis as { __platoCleanUps?: number }

/** Whether a clean-up is waiting or running; the daily backup waits for it (D11). */
export function cleanUpPending(): boolean {
  return (g.__platoCleanUps ?? 0) > 0
}

export interface CleanDeps {
  /** Whether the daily backup runs now; the clean-up waits for its end (D11). */
  backupRunning: () => boolean
  /** Called between the steps, for the test hook that stops Plato (D14). */
  stop?: (point: "after-vacuum") => void
  /** Tests only: what `VACUUM` does, so a test can make it fail (D16). */
  vacuum?: (sqlite: Sqlite) => void
  sleep?: (ms: number) => Promise<void>
}

type Step = "done" | "busy" | "failed"

const isBusy = (error: unknown) => {
  const code = (error as { code?: string }).code ?? ""
  return code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED")
}

/**
 * Runs `step` with `busy_timeout` 0, so a lock held elsewhere answers at once
 * instead of holding the server's thread; puts the old value back (D9).
 */
function withoutWaiting(sqlite: Sqlite, step: () => boolean): Step {
  const before = sqlite.pragma("busy_timeout", { simple: true }) as number
  sqlite.pragma("busy_timeout = 0")
  try {
    return step() ? "done" : "busy"
  } catch (error) {
    return isBusy(error) ? "busy" : "failed"
  } finally {
    sqlite.pragma(`busy_timeout = ${before}`)
  }
}

const vacuum = (sqlite: Sqlite) => {
  sqlite.exec("VACUUM")
}

/** One checkpoint; done only when nothing was busy and the log is empty. */
function checkpoint(sqlite: Sqlite): boolean {
  const [r] = sqlite.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[]
  if (r?.busy) return false
  const wal = `${sqlite.name}-wal`
  return !existsSync(wal) || statSync(wal).size === 0
}

async function tryFor(
  sqlite: Sqlite,
  step: () => boolean,
  sleep: (ms: number) => Promise<void>
): Promise<boolean> {
  const until = Date.now() + CLEAN_TRY_MS
  for (;;) {
    const r = withoutWaiting(sqlite, step)
    if (r === "done") return true
    if (r === "failed" || Date.now() >= until) return false
    await sleep(RETRY_MS)
  }
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * The clean-up after a delete (D9, D11): waits while the daily backup runs,
 * then `VACUUM`, then the checkpoint, which runs even when `VACUUM` did not
 * finish. True when both finished; what is left is done at the next start.
 */
export async function cleanUp(
  sqlite: Sqlite,
  deps: CleanDeps
): Promise<boolean> {
  const sleep = deps.sleep ?? pause
  g.__platoCleanUps = (g.__platoCleanUps ?? 0) + 1
  try {
    while (deps.backupRunning()) await sleep(BACKUP_WAIT_MS)
    const run = deps.vacuum ?? vacuum
    const vacuumed = await tryFor(sqlite, () => (run(sqlite), true), sleep)
    if (vacuumed) deps.stop?.("after-vacuum")
    const checkpointed = await tryFor(sqlite, () => checkpoint(sqlite), sleep)
    return vacuumed && checkpointed
  } finally {
    g.__platoCleanUps -= 1
  }
}

/**
 * At every start, before anything else uses the database (D10): the same two
 * steps on a connection of its own. Not only when `freelist_count` is above 0,
 * which does not count a freed cell inside a page still in use.
 */
export function cleanAtStart(
  path: string,
  log: Pick<Console, "error"> = console,
  // A test seam, as `CleanDeps.vacuum` is.
  vacuumStep: (sqlite: Sqlite) => void = vacuum
): void {
  if (!existsSync(path)) return
  let sqlite: Sqlite | undefined
  let tidy = true
  try {
    sqlite = new Database(path)
    sqlite.pragma("busy_timeout = 5000")
    sqlite.pragma("secure_delete = ON")
    // The checkpoint runs whether or not VACUUM did, as after a delete (D9).
    try {
      vacuumStep(sqlite)
    } catch {
      tidy = false
    }
    if (!checkpoint(sqlite)) tidy = false
  } catch {
    tidy = false
  } finally {
    sqlite?.close()
  }
  // A fixed line: the error could quote the file's content.
  if (!tidy)
    log.error("Plato could not tidy its database at start; it will try again.")
}
