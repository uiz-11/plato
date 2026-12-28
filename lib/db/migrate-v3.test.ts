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

import { openDb, type Db } from "./client"
import { migrate, migrationsFolder } from "./migrate"

// v3 T003, D40 and D56: the chat's two columns are added with ADD COLUMN, so
// a database of v2.4 keeps every row as it was.

const dirs: string[] = []
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "plato-chat-"))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** The migrations up to 0019, the last before v3. */
function beforeV3(): string {
  const folder = join(temp(), "migrations")
  cpSync(migrationsFolder, folder, { recursive: true })
  const journal = join(folder, "meta", "_journal.json")
  const j = JSON.parse(readFileSync(journal, "utf8")) as {
    entries: { idx: number; tag: string }[]
  }
  for (const e of j.entries.filter((e) => e.idx >= 20))
    rmSync(join(folder, `${e.tag}.sql`))
  j.entries = j.entries.filter((e) => e.idx < 20)
  writeFileSync(journal, JSON.stringify(j))
  return folder
}

const rows = (db: Db, table: string) =>
  db.$client.prepare(`SELECT * FROM ${table}`).all() as { id: unknown }[]

describe("the chat's columns (D40)", () => {
  it("adds them empty and changes no row", () => {
    const db = openDb(join(temp(), "plato.db"))
    migrate(db, beforeV3())
    db.$client.exec(`
      INSERT INTO subject (id, name, left_out, created_at, last_worked_at)
        VALUES ('s', 'Rust', '', 1, 2);
      INSERT INTO lesson (id, subject_id, number, title, agreed_at, created_at)
        VALUES ('l', 's', 1, 'Borrowing', 3, 4);
      INSERT INTO turn (id, lesson_id, seq, state, failure, started_at)
        VALUES ('t', 'l', 1, 'failed', 'usage_limit', 5);
      INSERT INTO entry (lesson_id, who, kind, body, turn_id, created_at)
        VALUES ('l', 'tutor', 'text', '{"text":"a"}', 't', 6);
    `)
    const tables = ["subject", "lesson", "turn", "entry"]
    const before = tables.map((t) => rows(db, t))
    migrate(db)
    // Less the subject and the chat of Reviews, which v3.3 makes.
    const [subject, lesson, turn, entry] = tables.map((t) =>
      rows(db, t).filter((r) => r.id !== "reviews")
    )
    expect(subject).toEqual(before[0])
    expect(lesson).toEqual([
      { ...before[1][0], session_id: null, noted_entry_id: 1 },
    ])
    expect(turn).toEqual([{ ...before[2][0], resets_at: null }])
    expect(entry).toEqual(before[3])
    db.$client.close()
  })
})
