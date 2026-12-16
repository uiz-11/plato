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
 * If an upgrade is staged and no build is _Building_, turns `next` into
 * `ready` and returns true: the caller must exit with status 0 at once.
 * A queued or paused build does not hold the upgrade (FR-005).
 */
export function applyStagedUpgrade(db: Db, folder: string): boolean {
  const next = join(folder, "next")
  if (!linked(next) && !existsSync(next)) return false
  const building = db
    .select({ id: build.id })
    .from(build)
    .where(eq(build.state, "building"))
    .get()
  if (building) return false
  renameSync(next, join(folder, "ready"))
  return true
}
