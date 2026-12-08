import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { unescapePlainText } from "./plain"
import { Workspace } from "./workspace"

// Amounts in plain-text fields (tasks T015; decision D22).

const ID = "how-encryption-works"
const FILE = `courses/${ID}/lessons/hash-functions.yaml`

describe("unescapePlainText", () => {
  let dir: string
  let ws: Workspace
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "plato-plain-"))
    cpSync("e2e/fixtures/content", dir, { recursive: true })
    ws = new Workspace(dir)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** Rewrites the line holding the first `title:` of the lesson. */
  const title = (scalar: string) => {
    const before = ws.read(FILE)
    const next = before.replace(/^title: .*$/m, `title: ${scalar}`)
    expect(next).not.toBe(before)
    ws.write(FILE, next)
    return next
  }

  it("removes the backslash in every YAML style, and nothing else", () => {
    for (const [written, fixed] of [
      ["It costs \\$5", "It costs $5"],
      ["'From \\$100 to \\$105'", "'From $100 to $105'"],
      ['"It costs \\\\$5"', '"It costs $5"'],
      ["|-\n  It costs \\$5", "|-\n  It costs $5"],
    ]) {
      const before = title(written)
      expect(unescapePlainText(ws, ID), written).toBeGreaterThan(0)
      expect(ws.read(FILE)).toBe(before.replace(written, fixed))
    }
  })

  it("leaves a lone dollar, a doubled backslash and a formula alone", () => {
    for (const written of [
      "It costs $5",
      "A \\\\$ sign",
      "Growth $a^n$ here",
    ]) {
      const before = title(written)
      expect(unescapePlainText(ws, ID), written).toBe(0)
      expect(ws.read(FILE)).toBe(before)
    }
  })

  it("leaves Markdown fields as written", () => {
    const before = ws.read(FILE)
    const next = before.replace("prompt: ", "prompt: It costs \\$5. ")
    expect(next).not.toBe(before)
    ws.write(FILE, next)
    expect(unescapePlainText(ws, ID)).toBe(0)
    expect(ws.read(FILE)).toBe(next)
  })

  it("leaves a file that does not match the schema", () => {
    const before = title("It costs \\$5")
    ws.write(FILE, `${before}\nslug: extra\n`)
    expect(unescapePlainText(ws, ID)).toBe(0)
  })
})
