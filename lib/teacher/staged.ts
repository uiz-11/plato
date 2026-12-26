// A staged upgrade (v1.6 plan: Upgrades, D12; v2 D133). `mac:upgrade` links
// `next` in the Plato folder; the worker, at one of its looks, hands the folder
// to the launcher by renaming it `ready` and exiting.

import { existsSync, lstatSync, renameSync } from "node:fs"
import { join } from "node:path"

import { gt } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { lesson } from "@/lib/db/schema"

/** How long a page's signal says that the learner is there (v3 FR-014). */
export const HERE_MS = 5 * 60_000

export interface StagedDeps {
  db: Db
  now: () => number
  /** The Plato folder, with `next` in it. */
  folder: string
  /** Answers this process is running or is about to. */
  running: () => number
  backupRunning: () => boolean
  exit: (code: number) => void
}

/** Is a link, even one whose target is gone, at `path`? */
function linked(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/**
 * What a look does about a staged upgrade:
 * - `none`: nothing staged.
 * - `hold`: staged, but an answer or a backup is running, or the learner is
 *   there (a page said so in the last 5 minutes). The next look asks again.
 * - `exit`: `next` was renamed to `ready` and the process exits with status 0.
 */
export function applyStaged(d: StagedDeps): "none" | "hold" | "exit" {
  const next = join(d.folder, "next")
  if (!linked(next) && !existsSync(next)) return "none"
  if (d.running() > 0 || d.backupRunning()) return "hold"
  const busy = d.db
    .select({ id: lesson.id })
    .from(lesson)
    .where(gt(lesson.lastHereAt, d.now() - HERE_MS))
    .get()
  if (busy) return "hold"
  try {
    renameSync(next, join(d.folder, "ready"))
  } catch (error) {
    // A `ready` the launcher has not taken yet, say: ask again at the next look.
    console.error("Staged upgrade: could not hand the folder over:", error)
    return "hold"
  }
  d.exit(0)
  return "exit"
}
