import { sql } from "drizzle-orm"
import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createTestDb } from "@/test/db"

import { dbPath } from "./client"

afterEach(() => vi.unstubAllEnvs())

describe("dbPath", () => {
  it("requires PLATO_DB_PATH in production", () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("PLATO_DB_PATH", "")
    expect(() => dbPath()).toThrow(/PLATO_DB_PATH is not set/)
  })

  it("requires an absolute path in production", () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("PLATO_DB_PATH", "plato.db")
    expect(() => dbPath()).toThrow(/absolute/)
    vi.stubEnv("PLATO_DB_PATH", "/data/plato.db")
    expect(dbPath()).toBe("/data/plato.db")
  })

  it("defaults to plato.db in development", () => {
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("PLATO_DB_PATH", "")
    expect(dbPath()).toBe("plato.db")
    vi.stubEnv("PLATO_DB_PATH", "dev/x.db")
    expect(dbPath()).toBe("dev/x.db")
  })
})

describe("transactions beside another connection (#115)", () => {
  let t: ReturnType<typeof createTestDb>
  let other: Database.Database
  beforeEach(() => {
    t = createTestDb()
    t.db.$client.exec("CREATE TABLE n (v); INSERT INTO n VALUES (0)")
    // No waiting: a taken lock fails at once.
    other = new Database(t.path, { timeout: 0 })
  })
  afterEach(() => {
    other.close()
    t.close()
  })

  const value = () => t.db.get<{ v: number }>(sql`SELECT v FROM n`)!.v
  const otherWrites = () => other.exec("UPDATE n SET v = v + 1")

  it("keeps a read-then-write from failing on a commit in between", () => {
    t.db.transaction((tx) => {
      tx.get(sql`SELECT v FROM n`)
      // Held off instead of committing under the snapshot.
      expect(otherWrites).toThrow(
        expect.objectContaining({ code: "SQLITE_BUSY" })
      )
      tx.run(sql`UPDATE n SET v = v + 10`)
    })
    expect(value()).toBe(10)
    otherWrites()
    expect(value()).toBe(11)
  })

  it("lets a transaction ask to be deferred", () => {
    t.db.transaction(
      (tx) => {
        tx.get(sql`SELECT v FROM n`)
        otherWrites()
      },
      { behavior: "deferred" }
    )
    expect(value()).toBe(1)
  })

  it("still nests and rolls back an inner transaction alone", () => {
    t.db.transaction((tx) => {
      tx.run(sql`UPDATE n SET v = 5`)
      expect(() =>
        tx.transaction((inner) => {
          inner.run(sql`UPDATE n SET v = 9`)
          throw new Error("inner")
        })
      ).toThrow("inner")
    })
    expect(value()).toBe(5)
  })
})
