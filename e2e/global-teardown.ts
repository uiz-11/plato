import { rmSync } from "node:fs"

import { lockPath } from "../lib/db/lock"

// Each run gets a fresh database (§10.1); remove it, its WAL files and its
// lock after.
export default function globalTeardown() {
  for (const path of [
    process.env.PLATO_E2E_DB_PATH,
    process.env.PLATO_E2E_EMPTY_DB_PATH,
  ]) {
    if (!path) continue
    rmSync(lockPath(path), { force: true })
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true })
  }
}
