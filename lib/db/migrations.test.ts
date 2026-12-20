import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { afterAll, describe, expect, it } from "vitest"

import {
  COURSE_TABLES,
  KEPT_TABLES,
  V16_LAST_TAG,
  V2_TABLES,
} from "@/lib/upgrade/courses"

import { openDb } from "./client"
import { migrate, migrationsFolder } from "./migrate"

// v2 T012, D156: no migration after v1.6's last drops a course table or
// changes its rows. The tables stay for T010's upgrade, which copies them
// before it empties them itself.

const V16_DB = join(process.cwd(), "test/fixtures/v1.6/plato.db")
const dirs: string[] = []
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "plato-migrations-"))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** The tables of `path` that are neither kept nor SQLite's own. */
function courseTablesOf(path: string): string[] {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    return (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .pluck()
        .all() as string[]
    )
      .filter((t) => !KEPT_TABLES.includes(t) && t !== "sqlite_sequence")
      .sort()
  } finally {
    db.close()
  }
}

interface Journal {
  entries: { idx: number; tag: string }[]
}

/** The migrations after v1.6's last, in the journal's order, and the problems. */
function v2Migrations(folder: string) {
  const journal = JSON.parse(
    readFileSync(join(folder, "meta", "_journal.json"), "utf8")
  ) as Journal
  const tags = journal.entries
    .slice()
    .sort((a, b) => a.idx - b.idx)
    .map((e) => e.tag)
  const problems: string[] = []
  const last = tags.indexOf(V16_LAST_TAG)
  if (last < 0) problems.push(`${V16_LAST_TAG} is not in the journal`)
  for (const t of tags)
    if (!existsSync(join(folder, `${t}.sql`)))
      problems.push(`${t} is in the journal with no file`)
  for (const f of readdirSync(folder).filter((f) => f.endsWith(".sql")))
    if (!tags.includes(f.slice(0, -4)))
      problems.push(`${f} has no journal entry, so it never runs`)
  const after = tags.slice(last + 1)
  if (after.length === 0) problems.push(`no migration after ${V16_LAST_TAG}`)
  return {
    problems,
    migrations: after
      .filter((t) => existsSync(join(folder, `${t}.sql`)))
      .map((tag) => ({
        tag,
        sql: readFileSync(join(folder, `${tag}.sql`), "utf8"),
      })),
  }
}

/** A table name as SQL may write it: bare, quoted, back-ticked, bracketed, `main.`. */
const NAME = String.raw`(?:(?:main|"main"|\x60main\x60|\[main\])\.)?(?:"([^"]+)"|\x60([^\x60]+)\x60|\[([^\]]+)\]|([A-Za-z_][\w]*))`
const nameOf = (m: RegExpMatchArray, from: number) =>
  m[from] ?? m[from + 1] ?? m[from + 2] ?? m[from + 3]

const FORMS: { form: string; re: RegExp }[] = [
  {
    form: "DROP TABLE",
    re: new RegExp(String.raw`^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${NAME}`, "i"),
  },
  {
    form: "ALTER TABLE",
    re: new RegExp(String.raw`^ALTER\s+TABLE\s+${NAME}`, "i"),
  },
  {
    form: "DELETE FROM",
    re: new RegExp(String.raw`^DELETE\s+FROM\s+${NAME}`, "i"),
  },
  {
    form: "UPDATE",
    re: new RegExp(String.raw`^UPDATE\s+(?:OR\s+\w+\s+)?${NAME}`, "i"),
  },
  {
    form: "INSERT INTO",
    re: new RegExp(String.raw`^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+${NAME}`, "i"),
  },
  {
    form: "REPLACE INTO",
    re: new RegExp(String.raw`^REPLACE\s+INTO\s+${NAME}`, "i"),
  },
]
const RENAME_TO = new RegExp(String.raw`\bRENAME\s+TO\s+${NAME}`, "i")

/** The statements of `sql` that drop, change or rebuild one of `tables`. */
export function courseChanges(
  sql: string,
  tables: readonly string[]
): string[] {
  const hits: string[] = []
  const statements = sql
    .split("--> statement-breakpoint")
    .map((s) =>
      s
        .split("\n")
        .filter((l) => !/^\s*--/.test(l))
        .join("\n")
        .trim()
    )
    .filter(Boolean)
  for (const s of statements) {
    const touched = new Set<string>()
    for (const { re } of FORMS) {
      const m = s.match(re)
      if (m) touched.add(nameOf(m, 1))
    }
    const renamed = s.match(RENAME_TO)
    if (renamed) touched.add(nameOf(renamed, 1))
    // drizzle-kit rebuilds a table as `__new_<table>`, copies and renames it.
    for (const m of s.matchAll(/__new_(\w+)/g)) touched.add(m[1])
    if ([...touched].some((t) => tables.includes(t))) hits.push(s)
  }
  return hits
}

/** Each course table's rows and stored definition. */
function snapshot(path: string) {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    return Object.fromEntries(
      COURSE_TABLES.map((t) => [
        t,
        {
          sql: db
            .prepare(
              "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?"
            )
            .pluck()
            .get(t),
          rows: db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all(),
        },
      ])
    )
  } finally {
    db.close()
  }
}

/** A copy of the v1.6 database migrated through `folder` with the real `migrate`. */
function migrateCopy(folder: string) {
  const path = join(tempDir(), "plato.db")
  cpSync(V16_DB, path)
  const before = snapshot(path)
  const db = openDb(path)
  try {
    migrate(db, folder)
  } finally {
    db.$client.close()
  }
  return { before, after: snapshot(path) }
}

/** A copy of the migrations with `sql` appended to the last one. */
function folderWith(sql: string): string {
  const folder = join(tempDir(), "migrations")
  cpSync(migrationsFolder, folder, { recursive: true })
  const { migrations } = v2Migrations(folder)
  const last = migrations[migrations.length - 1]
  writeFileSync(
    join(folder, `${last.tag}.sql`),
    `${last.sql.trimEnd()}\n--> statement-breakpoint\n${sql}\n`
  )
  return folder
}

describe("the course tables (D156)", () => {
  it("are v1.6's tables less the kept ones, and none is a v2 table", () => {
    expect(courseTablesOf(V16_DB)).toEqual([...COURSE_TABLES].sort())
    for (const t of COURSE_TABLES) expect(V2_TABLES, t).not.toContain(t)
  })

  it("would not match with a course table left out of the list", () => {
    const short = COURSE_TABLES.filter((t) => t !== "draft")
    expect(courseTablesOf(V16_DB)).not.toEqual(short.sort())
  })
})

describe("the migrations after v1.6 (D156)", () => {
  const { problems, migrations } = v2Migrations(migrationsFolder)

  it("are all in the journal, each with its file", () => {
    expect(problems).toEqual([])
    expect(migrations.map((m) => m.tag)).toContain("0017_v2_course_tables_kept")
  })

  it("drop, change or rebuild no course table", () => {
    for (const m of migrations)
      expect(courseChanges(m.sql, COURSE_TABLES), m.tag).toEqual([])
  })

  it("keep every course table's rows and definition", () => {
    const { before, after } = migrateCopy(migrationsFolder)
    for (const t of COURSE_TABLES)
      expect((before[t].rows as unknown[]).length, t).toBeGreaterThan(0)
    expect(after).toEqual(before)
  })

  it("reports a journal entry with no file, a file with no entry, and nothing after v1.6", () => {
    const folder = join(tempDir(), "broken")
    cpSync(migrationsFolder, folder, { recursive: true })
    rmSync(join(folder, "0017_v2_course_tables_kept.sql"))
    writeFileSync(join(folder, "9999_stray.sql"), "SELECT 1;\n")
    expect(v2Migrations(folder).problems).toEqual([
      "0017_v2_course_tables_kept is in the journal with no file",
      "9999_stray.sql has no journal entry, so it never runs",
    ])
    const journal = join(folder, "meta", "_journal.json")
    const j = JSON.parse(readFileSync(journal, "utf8")) as Journal
    const last = j.entries.find((e) => e.tag === V16_LAST_TAG)!.idx
    j.entries = j.entries.filter((e) => e.idx <= last)
    writeFileSync(journal, JSON.stringify(j))
    expect(v2Migrations(folder).problems).toContain(
      `no migration after ${V16_LAST_TAG}`
    )
  })
})

describe("the static check's own controls (D156)", () => {
  const forms = (t: string) => [
    `DROP TABLE ${t};`,
    `DROP TABLE IF EXISTS "${t}";`,
    `ALTER TABLE \`${t}\` ADD COLUMN x integer;`,
    `DELETE FROM [${t}];`,
    `UPDATE main.${t} SET id = id;`,
    `INSERT INTO main."${t}" SELECT * FROM ${t};`,
    `INSERT OR REPLACE INTO ${t} SELECT * FROM ${t};`,
    `REPLACE INTO ${t} SELECT * FROM ${t};`,
    `ALTER TABLE subject RENAME TO \`${t}\`;`,
    `CREATE TABLE \`__new_${t}\` (id text);`,
  ]

  it.each(COURSE_TABLES)("finds every form against %s", (t) => {
    for (const sql of forms(t))
      expect(
        courseChanges(
          `SELECT 1;\n--> statement-breakpoint\n${sql}`,
          COURSE_TABLES
        ),
        sql
      ).toHaveLength(1)
  })

  it.each(V2_TABLES.filter((t) => t !== "subject"))(
    "finds none of them against the v2 table %s",
    (t) => {
      for (const sql of forms(t)) {
        // The rename's source is `subject`; renaming to a v2 name is fine.
        expect(courseChanges(sql, COURSE_TABLES), sql).toEqual([])
      }
    }
  )

  it("does not count dropping an index or a trigger, or a comment", () => {
    const sql = [
      "DROP INDEX `build_one_active`;",
      "DROP TRIGGER build_no_reopen;",
      "-- DROP TABLE build;",
    ].join("\n--> statement-breakpoint\n")
    expect(courseChanges(sql, COURSE_TABLES)).toEqual([])
  })

  it.each(COURSE_TABLES)(
    "the behaviour check sees DELETE FROM %s added to a v2 migration",
    (t) => {
      const folder = folderWith(`DELETE FROM \`${t}\`;`)
      // A table other rows point to cannot be emptied: the migration fails,
      // which fails the behaviour test as well.
      let result: ReturnType<typeof migrateCopy> | Error
      try {
        result = migrateCopy(folder)
      } catch (error) {
        result = error as Error
      }
      if (result instanceof Error)
        expect(result.message).toMatch(/Failed to run the query/)
      else expect(result.after[t]).not.toEqual(result.before[t])
    }
  )
})
