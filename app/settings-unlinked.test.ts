import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

// v2 T009, D50 and D61: Preferences is not linked until T011. Only the tabs'
// own pages, the tab strip and the tests name its address.

const ROOTS = ["app", "components", "lib", "ios", "scripts"]
const ALLOWED = [
  join("app", "(shell)", "settings", "(tabs)") + "/",
  join("components", "plato", "tutor", "settings-tabs.tsx"),
]
const SOURCE = /\.(ts|tsx|js|jsx|mjs|swift|md)$/
const isTest = (f: string) => /\.test\.(ts|tsx)$/.test(f)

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

describe("/settings/preferences", () => {
  it("is named by no source outside the tabs' pages, the strip and the tests", () => {
    const all = ROOTS.flatMap(files)
    const naming = all.filter((f) =>
      readFileSync(f, "utf8").includes("/settings/preferences")
    )
    // Positive control: the strip does name it, so the search finds what it looks for.
    expect(naming).toContain(ALLOWED[1])
    expect(
      naming.filter(
        (f) => !isTest(f) && !ALLOWED.some((a) => f === a || f.startsWith(a))
      )
    ).toEqual([])
  })
})
