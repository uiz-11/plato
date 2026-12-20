import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"

// v2.1 D8: the saved language reads English for a value it does not know, for
// a database with no settings row, and for a database that cannot be opened.

let db: Db | null = null
vi.mock("@/lib/db/client", async (original) => ({
  ...(await original<typeof import("@/lib/db/client")>()),
  getDb: () => {
    if (!db) throw new Error("PLATO_DB_PATH is not set")
    return db
  },
}))

import { getLanguage, writeLanguage } from "./saved"

const folders: string[] = []
afterAll(() => {
  for (const f of folders) rmSync(f, { recursive: true, force: true })
})

beforeEach(() => {
  const folder = mkdtempSync(join(tmpdir(), "plato-saved-"))
  folders.push(folder)
  db = openDb(join(folder, "plato.db"))
  migrate(db)
})

describe("getLanguage", () => {
  it("reads what was written", () => {
    expect(getLanguage()).toBe("en")
    writeLanguage("zh")
    expect(getLanguage()).toBe("zh")
    writeLanguage("en")
    expect(getLanguage()).toBe("en")
  })

  it("reads English for a value it does not know", () => {
    const sqlite = db!.$client
    sqlite.pragma("ignore_check_constraints = 1")
    sqlite.prepare("UPDATE settings SET language = 'fr'").run()
    expect(getLanguage()).toBe("en")
    sqlite.prepare("UPDATE settings SET language = 'ZH'").run()
    expect(getLanguage()).toBe("en")
  })

  it("reads English with no settings row, and with no database", () => {
    db!.$client.prepare("DELETE FROM settings").run()
    expect(getLanguage()).toBe("en")
    db = null
    expect(getLanguage()).toBe("en")
  })
})
