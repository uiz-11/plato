// Writes MANIFEST.json for this folder: each table's row count and each file's SHA-256.
// Usage: node test/fixtures/v1.6/make-manifest.mjs <commit the data was made with>
// Plain node and better-sqlite3 only, so it outlives the courses' code (v2 T010, D40).
import { createHash } from "node:crypto"
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

import Database from "better-sqlite3"

const here = dirname(fileURLToPath(import.meta.url))
const walk = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
const files = {}
for (const f of ["built", "course-sources", "builds"].flatMap((d) => walk(join(here, d))).sort())
  files[relative(here, f)] = createHash("sha256").update(readFileSync(f)).digest("hex")
const db = new Database(join(here, "plato.db"), { readonly: true })
const tables = {}
for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY 1").all())
  tables[name] = db.prepare(`SELECT count(*) FROM "${name}"`).pluck().get()
db.close()
const db_sha = createHash("sha256").update(readFileSync(join(here, "plato.db"))).digest("hex")
writeFileSync(join(here, "MANIFEST.json"), JSON.stringify({ commit: process.argv[2], db_sha256: db_sha, tables, files }, null, 2) + "\n")
