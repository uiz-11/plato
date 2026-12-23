import "server-only"

import { spawn } from "node:child_process"
import { existsSync, readdirSync, rmSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

import { now as clockNow, timeZone } from "@/lib/clock"
import { addDays, learningDay } from "@/lib/engine/day"
import { removeOldCopies } from "@/lib/upgrade/courses"

import { cleanUpPending } from "./clean"
import { backupNameAt, backupTimeOf } from "./files"

// The daily backup of the always-on service (v1.6 FR-008, D24 to D30): at
// start-up and then every 10 minutes, if the learning day has no backup, run
// `scripts/db-backup.ts` as a child process, so pages and builds go on.

export const CHECK_MS = 10 * 60 * 1000
/** How long a `.tmp` folder nothing has changed in is a left-over (D26). */
export const STALE_TMP_MS = 60 * 60 * 1000
/** Backups older than this many learning days are removed (D28). */
export const KEEP_DAYS = 30

/** The check interval: `PLATO_BACKUP_CHECK_MS`, with test hooks only (D24). */
export function checkMs(
  env: Record<string, string | undefined> = process.env
): number {
  const set = env.PLATO_BACKUP_CHECK_MS
  if (!set) return CHECK_MS
  if (env.PLATO_TEST_HOOKS !== "1")
    throw new Error("PLATO_BACKUP_CHECK_MS is set without PLATO_TEST_HOOKS=1")
  const ms = Number(set)
  if (!Number.isInteger(ms) || ms < 100)
    throw new Error(
      `PLATO_BACKUP_CHECK_MS must be a whole number of ms, at least 100, got "${set}"`
    )
  return ms
}

export interface BackupRun {
  ok: boolean
  /** What the child printed, for the log of a failure. */
  output: string
}

export interface DailyBackupDeps {
  dbPath: string
  now: () => number
  zone: () => string
  /** Runs the backup into `dest` and says how it went. */
  run: (dest: string) => Promise<BackupRun>
  log: Pick<Console, "error" | "info">
  /** A backup has ended: the runner may look at a staged upgrade. */
  onEnd?: () => void
  /** The time `.tmp` folders are judged by: the real clock, not `now()`. */
  realNow?: () => number
}

export class DailyBackup {
  private tried: string | null = null
  private active = false
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: DailyBackupDeps) {}

  /** A backup child is running now. */
  get running(): boolean {
    return this.active
  }

  private get dir(): string {
    return join(dirname(resolve(this.deps.dbPath)), "backups")
  }

  start(ms: number): void {
    if (this.timer) return
    void this.check()
    this.timer = setInterval(() => void this.check(), ms)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** The completed backups: `[name, learning day]`. */
  private backups(): [string, string][] {
    let names: string[] = []
    try {
      names = readdirSync(this.dir)
    } catch {
      return []
    }
    const zone = this.deps.zone()
    return names.flatMap((name) => {
      const at = backupTimeOf(name)
      return at === null
        ? []
        : [[name, learningDay(at, zone)] as [string, string]]
    })
  }

  /** One look: starts today's backup if there is none and none was tried. */
  async check(): Promise<void> {
    // The clean-up after a delete comes first; the next check tries (v2.3 D11).
    if (this.active || cleanUpPending()) return
    const { now, zone, log } = this.deps
    const at = now()
    const day = learningDay(at, zone())
    if (this.tried === day) return
    if (this.backups().some(([, d]) => d === day)) {
      this.tried = day
      return
    }
    this.tried = day
    this.active = true
    try {
      this.removeStaleTmp()
      const dest = join(this.dir, backupNameAt(at))
      const result = await this.deps.run(dest)
      if (result.ok) {
        log.info(`Backed up to ${dest}`)
        this.prune(day)
      } else log.error(`The daily backup failed: ${result.output.trim()}`)
    } catch (error) {
      log.error("The daily backup failed:", error)
    } finally {
      this.active = false
      this.deps.onEnd?.()
    }
  }

  /** `plato-<timestamp>.tmp` folders nothing has touched for an hour (D26). */
  private removeStaleTmp(): void {
    const real = (this.deps.realNow ?? Date.now)()
    let names: string[] = []
    try {
      names = readdirSync(this.dir)
    } catch {
      return
    }
    for (const name of names) {
      if (!name.endsWith(".tmp") || backupTimeOf(name.slice(0, -4)) === null)
        continue
      const path = join(this.dir, name)
      try {
        if (real - statSync(path).mtimeMs > STALE_TMP_MS)
          rmSync(path, { recursive: true, force: true })
      } catch {
        // Gone already.
      }
    }
  }

  /** Backups of more than 30 learning days ago go; other names stay (D28). */
  private prune(today: string): void {
    const oldest = addDays(today, -KEEP_DAYS)
    for (const [name, day] of this.backups())
      if (day < oldest)
        rmSync(join(this.dir, name), { recursive: true, force: true })
    // v2's copy of the courses goes by the same day count (v2 D43).
    removeOldCopies(this.dir, today, (this.deps.realNow ?? Date.now)())
  }
}

/** Runs `node scripts/db-backup.ts <dest>` in the folder the server runs in. */
export function runBackupScript(dest: string): Promise<BackupRun> {
  return new Promise((resolveRun) => {
    const script = join(process.cwd(), "scripts/db-backup.ts")
    if (!existsSync(script))
      return resolveRun({ ok: false, output: `${script} is missing` })
    const child = spawn(process.execPath, [script, dest], {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    })
    let output = ""
    child.stdout.on("data", (d) => (output += d))
    child.stderr.on("data", (d) => (output += d))
    child.on("error", (e) => resolveRun({ ok: false, output: String(e) }))
    child.on("exit", (code, signal) =>
      resolveRun({
        ok: code === 0,
        output: code === 0 ? output : `${output}(exit ${code ?? signal})`,
      })
    )
  })
}

// On globalThis: instrumentation and the runner are bundled apart.
const g = globalThis as { __platoDailyBackup?: DailyBackup }

export function getDailyBackup(
  dbPath: string,
  onEnd?: () => void
): DailyBackup {
  return (g.__platoDailyBackup ??= new DailyBackup({
    dbPath,
    now: clockNow,
    zone: () => timeZone(),
    run: runBackupScript,
    log: console,
    onEnd,
  }))
}

/** Is the always-on service's backup running now? (D30) */
export function backupRunning(): boolean {
  return g.__platoDailyBackup?.running ?? false
}
