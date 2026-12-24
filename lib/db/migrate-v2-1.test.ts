import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { openDb } from "./client"
import { applyPendingRestore, pendingRestorePath } from "./files"
import { migrate, migrationsFolder } from "./migrate"

// v2.1 T001, D7: `settings.language` is added by one ALTER TABLE, reads
// English for a database that had none, and refuses any other value.

const dirs: string[] = []
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "plato-lang-"))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** The migrations up to v2's last: the language migration and later ones left out. */
function v2Folder(): string {
  const folder = join(temp(), "migrations")
  cpSync(migrationsFolder, folder, { recursive: true })
  const journal = join(folder, "meta", "_journal.json")
  const j = JSON.parse(readFileSync(journal, "utf8")) as {
    entries: { idx: number; tag: string }[]
  }
  for (const e of j.entries.filter((e) => e.idx >= 18))
    rmSync(join(folder, `${e.tag}.sql`))
  j.entries = j.entries.filter((e) => e.idx < 18)
  writeFileSync(journal, JSON.stringify(j))
  return folder
}

describe("the language column (D7)", () => {
  it("reads English on a v2 database and keeps its other settings", () => {
    const db = openDb(join(temp(), "plato.db"))
    migrate(db, v2Folder())
    db.$client
      .prepare("UPDATE settings SET session_minutes = 20, hide_timer = 1")
      .run()
    migrate(db)
    const row = db.$client.prepare("SELECT * FROM settings").get() as Record<
      string,
      unknown
    >
    expect(row).toMatchObject({
      id: 1,
      session_minutes: 20,
      hide_timer: 1,
      language: "en",
    })
    db.$client.close()
  })

  it("reads English on a v2 backup restored into v2.1", () => {
    const folder = temp()
    // A v2 backup: a database at v2's last migration, with its own settings.
    const backup = join(folder, "backup.db")
    const old = openDb(backup)
    migrate(old, v2Folder())
    old.$client.prepare("UPDATE settings SET session_minutes = 30").run()
    old.$client.pragma("wal_checkpoint(TRUNCATE)")
    old.$client.close()
    // The start-up stages it, swaps it in, and migrates.
    const live = join(folder, "plato.db")
    renameSync(backup, pendingRestorePath(live))
    expect(applyPendingRestore(live)?.status).toBe("restored")
    const db = openDb(live)
    migrate(db)
    expect(
      db.$client.prepare("SELECT session_minutes, language FROM settings").get()
    ).toEqual({ session_minutes: 30, language: "en" })
    db.$client.close()
  })

  it("reads English on a new database", () => {
    const db = openDb(join(temp(), "plato.db"))
    migrate(db)
    expect(
      db.$client.prepare("SELECT language FROM settings").pluck().get()
    ).toBe("en")
    db.$client.close()
  })

  it("takes en and zh and refuses any other value or NULL", () => {
    const db = openDb(join(temp(), "plato.db"))
    migrate(db)
    const set = (v: unknown) =>
      db.$client.prepare("UPDATE settings SET language = ?").run(v)
    set("zh")
    set("en")
    expect(() => set("fr")).toThrow(/CHECK/)
    expect(() => set("")).toThrow(/CHECK/)
    expect(() => set(null)).toThrow(/NOT NULL/)
    db.$client.close()
  })
})
