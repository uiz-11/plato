// npm run build:report -- <build-id> [--db <path>]
//
// Prints one build's timings, retries and token usage as Markdown (T014).
// Reads the database at --db, else PLATO_DB_PATH (default `plato.db`); the
// operator's builds are in `.pipeline/operator.db`. It never writes to it.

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
  process.stdout.write(
    buildReport(drizzle({ client, schema }), positionals[0]!)
  )
  client.close()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
