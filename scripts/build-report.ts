// npm run build:report -- <build-id> [--db <path>]
//
// Prints one build's timings, retries and token usage as Markdown (T014).
// Reads the database at --db, else PLATO_DB_PATH (default `plato.db`); the
// operator's builds are in `.pipeline/operator.db`. It opens it read-only,
// though SQLite may leave -wal and -shm files beside a WAL database.

import { parseArgs } from "node:util"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"

import { dbPath } from "@/lib/db/client"
import * as schema from "@/lib/db/schema"

import { buildReport } from "./lib/build-report"

const USAGE = "usage: npm run build:report -- <build-id> [--db <path>]"

try {
  const { values, positionals } = parseArgs({
    options: { db: { type: "string" } },
    allowPositionals: true,
  })
  if (positionals.length !== 1) throw new Error(USAGE)
  const client = new Database(values.db ?? dbPath(), {
    readonly: true,
    fileMustExist: true,
  })
  // Read-only, so it cannot migrate: a database from before 0006 has no usage.
  const columns = client.pragma("table_info(build_step)") as { name: string }[]
  if (!columns.length)
    throw new Error("This database has no builds: check --db or PLATO_DB_PATH")
  if (!columns.some((c) => c.name === "usage"))
    throw new Error(
      "This database predates token usage (migration 0006): start this version of Plato on it once (for .pipeline/operator.db, run `npm run course:build -- connect`, which migrates it before signing in, and press Ctrl-C once the address prints), then run the report again"
    )
  process.stdout.write(
    buildReport(drizzle({ client, schema }), positionals[0]!)
  )
  client.close()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
