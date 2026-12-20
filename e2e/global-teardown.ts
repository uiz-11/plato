import { rmSync } from "node:fs"
import { dirname } from "node:path"

import { lockPath } from "../lib/db/lock"

// Each run gets a fresh database (§10.1); remove its folder after.
export default function globalTeardown() {
  for (const path of [
    process.env.PLATO_E2E_DB_PATH,
    process.env.PLATO_E2E_EMPTY_DB_PATH,
  ]) {
    if (!path) continue
    rmSync(lockPath(path), { force: true })
    // The database's own folder, with its built, backups and credentials.
    rmSync(dirname(path), { recursive: true, force: true })
  }
}
