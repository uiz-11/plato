import { existsSync, lstatSync, renameSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

import { eq } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { build } from "@/lib/db/schema"

// A staged upgrade (v1.6 plan: Upgrades, D12). `mac:upgrade` links `next` in
// the Plato folder; the runner, the only thing that starts builds, hands the
// folder to the launcher by renaming it `ready` and exiting.

/** The Plato folder, two levels above `<folder>/data/plato.db` (D12). */
export function platoFolderOf(dbPath: string): string {
  return dirname(dirname(resolve(dbPath)))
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
 * A staged upgrade and what the runner does about it (D12, D30):
 * - `none`: nothing staged, or a build is _Building_ and runs to its end.
 * - `hold`: staged, no build running, but a backup is: start no more builds.
 * - `exit`: `next` was renamed to `ready`: the caller exits with status 0.
 * A queued or paused build does not hold the upgrade (FR-005).
 */
export function stagedUpgrade(
  db: Db,
  folder: string,
  backupRunning: () => boolean = () => false
): "none" | "hold" | "exit" {
  const next = join(folder, "next")
  if (!linked(next) && !existsSync(next)) return "none"
  const building = db
    .select({ id: build.id })
    .from(build)
    .where(eq(build.state, "building"))
    .get()
  if (building) return "none"
  if (backupRunning()) return "hold"
  renameSync(next, join(folder, "ready"))
  return "exit"
}
