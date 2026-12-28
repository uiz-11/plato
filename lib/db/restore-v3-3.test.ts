import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { openDb, type Db } from "./client"
import { applyPendingRestore, backupDb, stageRestore } from "./files"
import { migrate, migrationsFolder } from "./migrate"

// v3.3 T001: what a restored backup had going is dealt with, in the staged
// copy; the backup's own file does not change.

const dirs: string[] = []
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "plato-restore-"))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const rows = (db: Db, sql: string) =>
  db.$client.prepare(sql).all() as Record<string, unknown>[]

describe("a restored backup of v3.3", () => {
  it("ends its review, drops its unwritten note and notes nothing old", () => {
    const dir = temp()
    const db = openDb(join(dir, "plato.db"))
    migrate(db)
    db.$client.exec(`
      INSERT INTO entry (id, lesson_id, who, kind, body, created_at)
        VALUES (5, 'reviews', 'learner', 'text', '{"text":"a"}', 1);
      INSERT INTO review (id, lesson_id, first_entry_id, began_at)
        VALUES ('r', 'reviews', 5, 1);
      INSERT INTO lesson_note
          (id, subject_id, review, first_at, last_at, unanswered, written_at)
        VALUES ('no', 'reviews', 1, 1, 2, 0, NULL),
               ('yes', 'reviews', 1, 1, 2, 0, 3);
    `)
    const backup = join(dir, "backup.db")
    backupDb(join(dir, "plato.db"), backup)
    db.$client.close()
    const before = readFileSync(backup)

    const to = join(temp(), "plato.db")
    const now = new Date()
    stageRestore(backup, to, migrationsFolder, now)
    expect(applyPendingRestore(to, { migrationsFolder, now })?.status).toBe(
      "restored"
    )

    const restored = openDb(to)
    expect(rows(restored, "SELECT ended_at FROM review")).toEqual([
      { ended_at: now.getTime() },
    ])
    expect(rows(restored, "SELECT id FROM lesson_note")).toEqual([
      { id: "yes" },
    ])
    expect(
      rows(restored, "SELECT noted_entry_id FROM lesson WHERE id = 'reviews'")
    ).toEqual([{ noted_entry_id: 5 }])
    restored.$client.close()
    expect(readFileSync(backup)).toEqual(before)
  })
})
