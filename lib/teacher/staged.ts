// A staged upgrade (v1.6 plan: Upgrades, D12; v2 D133). `mac:upgrade` links
// `next` in the Plato folder; the worker, at one of its looks, hands the folder
// to the launcher by renaming it `ready` and exiting.

import { existsSync, lstatSync, renameSync } from "node:fs"
import { join } from "node:path"

import { and, gt, isNotNull, or } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { lesson } from "@/lib/db/schema"

import { SIGNAL_GAP_MS } from "../tutor/limits"

export interface StagedDeps {
  db: Db
  now: () => number
  /** The Plato folder, with `next` in it. */
  folder: string
  /** Calls this process is running: the tutor writing, the note, the preparing. */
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
 * - `hold`: staged, but a call, a job of the work after a lesson, a backup, or
 *   the learner (a page said so in the last 40 s) is there. The next look
 *   asks again.
 * - `exit`: `next` was renamed to `ready` and the process exits with status 0.
 */
export function applyStaged(d: StagedDeps): "none" | "hold" | "exit" {
  const next = join(d.folder, "next")
  if (!linked(next) && !existsSync(next)) return "none"
  if (d.running() > 0 || d.backupRunning()) return "hold"
  const busy = d.db
    .select({ id: lesson.id })
    .from(lesson)
    .where(
      or(
        isNotNull(lesson.afterRunningAt),
        isNotNull(lesson.prepareRunningAt),
        and(
          isNotNull(lesson.lastHereAt),
          gt(lesson.lastHereAt, d.now() - SIGNAL_GAP_MS)
        )
      )
    )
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
