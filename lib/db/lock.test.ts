import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { lockOrExit, lockPath, takeLock } from "./lock"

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
    vi.restoreAllMocks()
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

  it("is one lock for a folder reached through a link", () => {
    mkdirSync(join(dir, "real"))
    symlinkSync(join(dir, "real"), join(dir, "linked"))
    take(join(dir, "real", "plato.db"))
    expect(() => take(join(dir, "linked", "plato.db"))).toThrow(busy)
  })

  it("does not start on a lock file it cannot write", () => {
    const path = join(dir, "plato.db")
    writeFileSync(lockPath(path), "")
    chmodSync(lockPath(path), 0o444)
    const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never)
    const log = vi.spyOn(console, "error").mockReturnValue(undefined)
    lockOrExit(path)
    expect(exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(log).toHaveBeenCalledExactlyOnceWith(
      `Could not lock ${path} at start-up:`,
      expect.objectContaining({ code: "EACCES" })
    )
  })

  it("creates the database's folder on a first start", () => {
    expect(() => take(join(dir, "new", "plato.db"))).not.toThrow()
  })
})
