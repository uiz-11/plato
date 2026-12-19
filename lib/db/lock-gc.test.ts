import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, it } from "vitest"

// The lock survives garbage collection: lockOrExit keeps its connection reachable.
it("lockOrExit's lock is still held after a garbage collection", () => {
  const dir = mkdtempSync(join(tmpdir(), "plato-lock-gc-"))
  const lock = join(import.meta.dirname, "lock.ts")
  const script = `
    import { lockOrExit, takeLock } from ${JSON.stringify(lock)}
    lockOrExit(${JSON.stringify(join(dir, "plato.db"))})
    for (let i = 0; i < 5; i++) { global.gc(); await new Promise((r) => setTimeout(r, 50)) }
    try { takeLock(${JSON.stringify(join(dir, "plato.db"))}, 0); console.log("LOST") }
    catch (e) { console.log("HELD " + e.code) }
    process.exit(0)`
  try {
    const out = execFileSync(
      process.execPath,
      [
        "--expose-gc",
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        script,
      ],
      { cwd: process.cwd(), encoding: "utf8" }
    )
    expect(out.trim()).toBe("HELD SQLITE_BUSY")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
