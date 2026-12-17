import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import { expect, it } from "vitest"

// v2 D11: all time in the v2 code goes through `now()`, so that a frozen test
// clock freezes all of it. The real clock may be read only on a line that says
// why with `// real clock`.

const ROOT = join(import.meta.dirname, "../..")
const DIRS = [
  "lib/tutor",
  "app/api/lessons",
  "app/api/test/tutor",
  "app/api/test/worker",
]

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(join(ROOT, p)).isDirectory()) return files(p)
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : []
  })
}

it("reads the real clock only where it says so", () => {
  const all = DIRS.flatMap(files)
  expect(all.length).toBeGreaterThan(8)
  const bad: string[] = []
  for (const f of all)
    readFileSync(join(ROOT, f), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (
          /\bDate\.now\(\)|\bnew Date\(/.test(line) &&
          !line.includes("// real clock")
        )
          bad.push(`${f}:${i + 1}: ${line.trim()}`)
      })
  expect(bad).toEqual([])
})
