import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { removeBeforeV3 } from "@/lib/upgrade/to-v3"

import { openDb, type Db } from "./client"
import { migrate, migrationsFolder } from "./migrate"

// v3.3 T001, D1 to D4: the chat Reviews is made once, and nothing from before
// the upgrade counts towards a note.

const dirs: string[] = []
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "plato-reviews-"))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** The migrations up to 0021, the last before v3.3. */
function before(): string {
  const folder = join(temp(), "migrations")
  cpSync(migrationsFolder, folder, { recursive: true })
  const journal = join(folder, "meta", "_journal.json")
  const j = JSON.parse(readFileSync(journal, "utf8")) as {
    entries: { idx: number; tag: string }[]
  }
  for (const e of j.entries.filter((e) => e.idx >= 22))
    rmSync(join(folder, `${e.tag}.sql`))
  j.entries = j.entries.filter((e) => e.idx < 22)
  writeFileSync(journal, JSON.stringify(j))
  return folder
}

const rows = (db: Db, sql: string) =>
  db.$client.prepare(sql).all() as Record<string, unknown>[]

describe("the upgrade to v3.3", () => {
  it("makes Reviews once, deals with every chat and changes no message", () => {
    const db = openDb(join(temp(), "plato.db"))
    migrate(db, before())
    db.$client.exec(`
      INSERT INTO subject (id, name, created_at, last_worked_at)
        VALUES ('s', 'Rust', 1, 2), ('t', NULL, 1, 2);
      INSERT INTO lesson (id, subject_id, number, session_id, created_at)
        VALUES ('a', 's', 1, 'x', 3), ('b', 't', 1, 'y', 3);
      INSERT INTO entry (id, lesson_id, who, kind, body, created_at)
        VALUES (7, 'a', 'learner', 'text', '{"text":"one"}', 4),
               (9, 'a', 'learner', 'text', '{"text":"two"}', 5);
    `)
    const messages = rows(db, "SELECT * FROM entry")
    migrate(db)
    migrate(db)
    expect(rows(db, "SELECT * FROM entry")).toEqual(messages)
    expect(
      rows(db, "SELECT id, noted_entry_id FROM lesson ORDER BY id")
    ).toEqual([
      { id: "a", noted_entry_id: 9 },
      { id: "b", noted_entry_id: 0 },
      { id: "reviews", noted_entry_id: 0 },
    ])
    expect(rows(db, "SELECT name FROM subject WHERE id = 'reviews'")).toEqual([
      { name: null },
    ])
    db.$client.close()
  })

  it("keeps Reviews when the start removes what is from before v3", () => {
    const path = join(temp(), "plato.db")
    const db = openDb(path)
    migrate(db, before())
    db.$client.exec(`
      INSERT INTO subject (id, name, created_at, last_worked_at)
        VALUES ('old', 'Rust', 1, 2);
    `)
    migrate(db)
    db.$client.close()
    expect(
      removeBeforeV3({ dbPath: path, credentialsDir: temp() }).subjects
    ).toBe(1)
    const after = openDb(path)
    expect(rows(after, "SELECT id FROM subject")).toEqual([{ id: "reviews" }])
    after.$client.close()
  })
})
