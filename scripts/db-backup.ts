// npm run db:backup [-- <folder>]   (§12.2; v1.1 T013)
//
// Writes a backup folder: `plato.db`, a consistent copy of the database at
// PLATO_DB_PATH (default `plato.db`) made with `VACUUM INTO`, and `built/`,
// the courses the app built and published from PLATO_BUILT_DIR, which the
// database's *Done* builds and learner progress refer to. It leaves out
// credentials and unfinished builds. `course-sources/` holds the kept sources
// of unfinished courses, whose lessons are copied only as far as published
// (v1.2 D22). Safe while the server runs. Without a
// name it writes `backups/plato-<timestamp>/` beside the database. The image
// ships this script, so on the host run it inside the container.

import { dirname, join, resolve } from "node:path"

import { backup, backupFileName, builtDirOf } from "../lib/db/files.ts"

const args = process.argv.slice(2)
if (args.length > 1 || args[0]?.startsWith("-")) {
  console.error("usage: npm run db:backup [-- <folder>]")
  process.exit(2)
}
const src = resolve(process.env.PLATO_DB_PATH || "plato.db")
const dest = resolve(
  args[0] ??
    join(dirname(src), "backups", backupFileName().replace(/\.db$/, ""))
)

try {
  const info = backup(src, builtDirOf(), dest)
  console.log(`Backed up ${src} to ${dest}`)
  console.log(
    `${info.migrations} migrations, ${info.requests} requests, ${info.attempts} attempts, ${info.courses} built courses, ${info.stores} source stores.`
  )
} catch (error) {
  console.error(
    "Backup failed:",
    error instanceof Error ? error.message : error
  )
  process.exit(1)
}
