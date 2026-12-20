import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// Plato.app of T004 (FR-007). It touches neither Applications, the real port
// 3000 nor the user's data.

const MAC = join(process.cwd(), "scripts/mac")
let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "plato-app-")))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe.skipIf(process.platform !== "darwin")("make-app.sh", () => {
  const make = (...args: string[]) =>
    spawnSync("bash", [join(MAC, "make-app.sh"), ...args], {
      encoding: "utf8",
    })

  it("compiles an app that opens Plato's address, with Plato's icon", () => {
    const r = make(join(dir, "Apps"))
    expect(r.status).toBe(0)
    const app = join(dir, "Apps/Plato.app")
    const script = spawnSync(
      "osadecompile",
      [join(app, "Contents/Resources/Scripts/main.scpt")],
      { encoding: "utf8" }
    )
    expect(script.stdout.trim()).toBe('open location "http://127.0.0.1:3000/"')
    expect(
      readFileSync(join(app, "Contents/Resources/applet.icns")).equals(
        readFileSync(join(MAC, "Plato.icns"))
      )
    ).toBe(true)
    // The icon is read from the file, not from osacompile's own asset.
    const plist = readFileSync(join(app, "Contents/Info.plist"), "utf8")
    expect(plist).not.toContain("CFBundleIconName")
    expect(
      spawnSync("codesign", ["--verify", "--deep", "--strict", app]).status
    ).toBe(0)
  })

  it("does not replace an app that is there", () => {
    expect(make(dir).status).toBe(0)
    const again = make(dir)
    expect(again.status).toBe(1)
    expect(again.stderr).toMatch(/is there already/)
  })
})
