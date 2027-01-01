import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

// CI skips its checks when a change is only docs/ or .claude/. The
// wireframes that the word list's tests read are under test/, so they count as code.

const dir = mkdtempSync(join(tmpdir(), "ci-code-changed-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function decide(paths: string[]): string {
  const file = join(dir, "changed.txt")
  writeFileSync(file, paths.map((p) => `${p}\n`).join(""))
  return execFileSync(
    "sh",
    [join(import.meta.dirname, "ci-code-changed.sh"), file],
    {
      encoding: "utf8",
    }
  ).trim()
}

describe("which changes run CI's checks", () => {
  it("runs them for a change to code", () => {
    expect(decide(["lib/chat/gone.ts"])).toBe("code=true")
    expect(decide(["docs/v2.3/plan.md", "app/page.tsx"])).toBe("code=true")
  })

  it("runs them for a change to wireframes alone", () => {
    expect(decide(["test/fixtures/wireframes/v2.3.html"])).toBe("code=true")
    expect(
      decide(["test/fixtures/wireframes/v2.1.html", "docs/deployment.md"])
    ).toBe("code=true")
  })

  it("skips them for other docs and .claude/ alone", () => {
    expect(decide(["docs/v2.3/plan.md", "docs/v2.3/decisions.md"])).toBe(
      "code=false"
    )
    expect(decide([".claude/settings.json"])).toBe("code=false")
    expect(decide(["docs/wireframes.md"])).toBe("code=false")
  })
})
