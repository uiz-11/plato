// npm run db:restore -- <backup>   (§12.2; v1.1 T013)
//
// Checks a backup (a folder from `db:backup`, or a lone database file as v1
// wrote) and stages it: the database as `<PLATO_DB_PATH>.restore` and a
// folder's built catalog as `<PLATO_BUILT_DIR>.restore` and its source stores
// as `course-sources.restore` beside the database. The server swaps
// them in when it next starts, before its build runner, moving the current
// ones aside as `….pre-restore-<timestamp>`, so restart the server
// afterwards, within an hour: an older staged restore is ignored. To cancel,
// delete the staged files.
// The image ships this script: inside the container run
// `node scripts/db-restore.ts <backup>`, then restart the container.

import { join, resolve } from "node:path"

import {
  builtDirOf,
  pendingBuiltPath,
  pendingSourcesPath,
  stageRestore,
} from "../lib/db/files.ts"

const args = process.argv.slice(2)
if (args.length !== 1 || args[0].startsWith("-")) {
  console.error("usage: npm run db:restore -- <backup>")
  process.exit(2)
}
const dbPath = resolve(process.env.PLATO_DB_PATH || "plato.db")
const builtDir = builtDirOf()

try {
  const { staged, info, courses } = stageRestore(
    resolve(args[0]),
    dbPath,
    join(import.meta.dirname, "..", "lib", "db", "migrations"),
    new Date(),
    builtDir
  )
  console.log(`Staged ${resolve(args[0])} as ${staged}`)
  console.log(
    `${info.migrations} migrations, ${info.requests} requests, ${info.attempts} attempts` +
      (courses === null
        ? ". It has no built catalog, so the current one stays."
        : `, ${courses} built courses.`)
  )
  console.log("Restart the server within an hour to restore it.")
  console.log(
    `To cancel instead, delete ${staged}` +
      (courses === null
        ? "."
        : `, ${pendingBuiltPath(builtDir)} and ${pendingSourcesPath(dbPath)}.`)
  )
} catch (error) {
  console.error(
    "Restore failed:",
    error instanceof Error ? error.message : error
  )
  process.exit(1)
}
