import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

// v2 T008, D80: Today's new blocks are at `/today`, which nothing links to
// until T011 shows them at `/`. No source names the address as a link.

const ROOTS = ["app", "components", "lib", "ios", "scripts"]
const SOURCE = /\.(ts|tsx|js|jsx|mjs|swift|md)$/
const isTest = (f: string) => /\.test\.(ts|tsx)$/.test(f)
const NAMED = /["'`]\/today["'`?#]/

function files(dir: string): string[] {
  let out: string[] = []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of names) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out = out.concat(files(p))
    else if (SOURCE.test(name)) out.push(p)
  }
  return out
}

describe("/today", () => {
  it("is named by no source but the tests", () => {
    // Positive control: the pattern finds the address where it is written.
    expect(NAMED.test('href="/today"')).toBe(true)
    expect(NAMED.test('import "@/lib/dal/today"')).toBe(false)
    const naming = ROOTS.flatMap(files).filter(
      (f) => !isTest(f) && NAMED.test(readFileSync(f, "utf8"))
    )
    expect(naming).toEqual([])
  })
})
