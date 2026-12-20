import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { COURSE_FOLDERS, COURSE_TABLES } from "@/lib/upgrade/courses"

import { killAt, migrateOrExit } from "./migrate"

// v2 T011, D132 and D138: the first start on v1.6 data copies, migrates and
// removes the courses before anything answers; a test kills it by name.

const FIXTURE = join(process.cwd(), "test/fixtures/v1.6")
let dir: string
let data: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-start-"))
  data = join(dir, "data")
  cpSync(FIXTURE, data, {
    recursive: true,
    filter: (s) => !/MANIFEST|README|make/.test(s.slice(FIXTURE.length)),
  })
  vi.stubEnv("PLATO_DB_PATH", join(data, "plato.db"))
  vi.stubEnv("PLATO_TIME_ZONE", "UTC")
  vi.stubEnv("PLATO_BUILT_DIR", join(data, "built"))
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const tables = () => {
  const db = new Database(join(data, "plato.db"), { readonly: true })
  try {
    return db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .pluck()
      .all() as string[]
  } finally {
    db.close()
  }
}

describe("migrateOrExit on v1.6 data", () => {
  it("makes the copy, migrates, drops the course tables and removes the folders, before returning", () => {
    expect(tables()).toEqual(expect.arrayContaining(COURSE_TABLES))
    migrateOrExit()
    const now = tables()
    for (const t of COURSE_TABLES) expect(now).not.toContain(t)
    expect(now).toEqual(
      expect.arrayContaining(["subject", "lesson", "settings"])
    )
    for (const f of COURSE_FOLDERS)
      expect(existsSync(join(data, f)), f).toBe(false)
    const copies = readdirSync(join(data, "backups")).filter((n) =>
      n.startsWith("before-v2-")
    )
    expect(copies).toHaveLength(1)
    for (const f of COURSE_FOLDERS)
      expect(existsSync(join(data, "backups", copies[0], f)), f).toBe(true)
  })

  it("works on the database it was given, whatever its file is called, and makes no plato.db beside it", () => {
    renameSync(join(data, "plato.db"), join(data, "other.db"))
    vi.stubEnv("PLATO_DB_PATH", join(data, "other.db"))
    migrateOrExit()
    expect(existsSync(join(data, "plato.db"))).toBe(false)
    const db = new Database(join(data, "other.db"), { readonly: true })
    const now = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .pluck()
      .all() as string[]
    db.close()
    for (const t of COURSE_TABLES) expect(now).not.toContain(t)
    expect(now).toContain("subject")
    expect(
      readdirSync(join(data, "backups")).filter((n) =>
        n.startsWith("before-v2-")
      )
    ).toHaveLength(1)
  })

  it("exits with 1, and removes nothing, when the copy cannot be made", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("exit")
    }) as never)
    vi.spyOn(console, "error").mockImplementation(() => {})
    // A file where the backups folder has to be makes the copy impossible.
    cpSync(join(data, "plato.db"), join(data, "backups"))
    expect(() => migrateOrExit()).toThrow("exit")
    expect(exit).toHaveBeenCalledWith(1)
    expect(tables()).toEqual(expect.arrayContaining(COURSE_TABLES))
    for (const f of COURSE_FOLDERS)
      expect(existsSync(join(data, f)), f).toBe(true)
  })
})

describe("killAt", () => {
  it("kills at the named point, and at the nth time it is reached", () => {
    const kill = vi.fn()
    const stop = killAt(
      { PLATO_TEST_HOOKS: "1", PLATO_UPGRADE_STOP: "folder copied:2" },
      kill
    )!
    stop("start")
    stop("folder copied")
    expect(kill).not.toHaveBeenCalled()
    stop("folder copied")
    expect(kill).toHaveBeenCalledTimes(1)
  })

  it("refuses a point that does not exist or a count that is not 1 or more", () => {
    for (const bad of ["table droped", "start:x", "start:0", "start:1.5", ":2"])
      expect(() =>
        killAt({ PLATO_TEST_HOOKS: "1", PLATO_UPGRADE_STOP: bad }, vi.fn())
      ).toThrow(/not a stop point/)
  })

  it("is off without the test hooks, with the variable unset or empty", () => {
    expect(killAt({ PLATO_UPGRADE_STOP: "start" }, vi.fn())).toBeUndefined()
    expect(
      killAt({ PLATO_TEST_HOOKS: "0", PLATO_UPGRADE_STOP: "start" })
    ).toBeUndefined()
    expect(killAt({ PLATO_TEST_HOOKS: "1" })).toBeUndefined()
    expect(
      killAt({ PLATO_TEST_HOOKS: "1", PLATO_UPGRADE_STOP: "" })
    ).toBeUndefined()
  })
})
