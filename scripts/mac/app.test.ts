import { spawn, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs"
import { createServer, type Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// Plato.app and the phone-step script of T004 (FR-007, N3). Neither touches
// Applications, the real port 3000 or the user's data.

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

describe("gate-steps.mjs", () => {
  let server: Server
  let url: string
  let calls: unknown[]
  beforeEach(async () => {
    calls = []
    server = createServer((req, res) => {
      let body = ""
      req.on("data", (c) => (body += c))
      req.on("end", () => {
        calls.push({
          path: req.url,
          auth: req.headers.authorization,
          body: JSON.parse(body),
        })
        res.setHeader("content-type", "application/json")
        res.end("{}")
      })
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const address = server.address()
    url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/`
  })
  afterEach(() => new Promise<void>((r) => server.close(() => r())))

  const run = (answers: string[], env: Record<string, string> = {}) =>
    new Promise<{ status: number | null; out: string }>((resolve) => {
      const child = spawn("node", [join(MAC, "gate-steps.mjs"), url], {
        env: {
          ...process.env,
          PLATO_PASSCODE: "a-test-passcode-of-20-ch",
          GATE_STEPS: "3",
          GATE_GAP_MS: "0",
          GATE_ANSWER_MS: "400",
          ...env,
        },
      })
      let out = ""
      child.stdout.on("data", (c) => (out += c))
      child.on("close", (status) => resolve({ status, out }))
      // Return, then the answer, for each step, as a person would.
      let i = 0
      const feed = () => {
        if (i >= answers.length) return
        child.stdin.write(answers[i++] + "\n")
        setTimeout(feed, 60)
      }
      setTimeout(feed, 100)
    })

  const releases = () =>
    calls.filter((c) => (c as { body: { release?: boolean } }).body.release)

  it("releases one step at a time and passes when every answer is y", async () => {
    const r = await run(["", "y", "", "y", "", "y"])
    expect(r.status).toBe(0)
    expect(r.out).toContain("N3 passed: 3 steps")
    // The hold, three releases, and the last call that lets everything go.
    expect(calls).toHaveLength(5)
    expect(calls[0]).toMatchObject({
      path: "/api/test/builder-gate",
      auth: "Bearer a-test-passcode-of-20-ch",
      body: { hold: "find sources" },
    })
    expect(releases()).toHaveLength(4)
    expect(r.out).not.toContain("a-test-passcode")
  })

  it("fails at an n, writes the step and the time, and does not ask again", async () => {
    const r = await run(["", "y", "", "n", "", "y"])
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/N3 failed at step 2, \d{4}-\d\d-\d\dT[\d:.]+Z/)
    expect(r.out).not.toContain("Step 3")
  })

  it("fails when there is no answer in time", async () => {
    const r = await run([""])
    expect(r.status).toBe(1)
    expect(r.out).toMatch(/N3 failed at step 1, .*no answer/)
  })

  it("waits at least the gap before it releases the next step", async () => {
    const t = Date.now()
    await run(["", "y", "", "y", "", "y"], { GATE_GAP_MS: "500" })
    expect(Date.now() - t).toBeGreaterThanOrEqual(900)
  })

  it("needs a passcode and an address", () => {
    const r = spawnSync("node", [join(MAC, "gate-steps.mjs")], {
      env: { PATH: process.env.PATH ?? "" } as NodeJS.ProcessEnv,
      encoding: "utf8",
    })
    expect(r.status).toBe(2)
    expect(existsSync(join(MAC, "gate-steps.mjs"))).toBe(true)
  })
})
