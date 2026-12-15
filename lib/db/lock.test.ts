import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { lockPath, takeLock } from "./lock"

// Between processes and through the server's start-up: e2e/one-plato.spec.ts.
describe("takeLock (v1.6 T001)", () => {
  let dir: string
  let held: Database.Database[]
  const take = (path: string) => {
    const lock = takeLock(path, 0)
    held.push(lock)
    return lock
  }
  const busy = expect.objectContaining({ code: "SQLITE_BUSY" })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "plato-lock-"))
    held = []
  })
  afterEach(() => {
    for (const lock of held) lock.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it("refuses a second holder until the first lets go", () => {
    const path = join(dir, "plato.db")
    const first = take(path)
    expect(() => take(path)).toThrow(busy)
    first.close()
    expect(() => take(path)).not.toThrow()
  })

  it("keeps databases in one folder apart", () => {
    take(join(dir, "a.db"))
    expect(() => take(join(dir, "b.db"))).not.toThrow()
    expect(lockPath(join(dir, "plato.db"))).toBe(join(dir, "plato.lock"))
  })

  it("is one lock for a database reached through a link", () => {
    const real = join(dir, "real")
    const other = join(dir, "other")
    mkdirSync(real)
    mkdirSync(other)
    const path = join(real, "plato.db")
    new Database(path).exec("CREATE TABLE t (v)").close()
    symlinkSync(path, join(other, "linked.db"))
    symlinkSync(real, join(dir, "folder"))
    take(path)
    expect(() => take(join(other, "linked.db"))).toThrow(busy)
    expect(() => take(join(dir, "folder", "plato.db"))).toThrow(busy)
  })

  it("creates the database's folder on a first start", () => {
    expect(() => take(join(dir, "new", "plato.db"))).not.toThrow()
  })
})
