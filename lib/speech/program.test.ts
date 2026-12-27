// @vitest-environment node
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import type { AddressInfo } from "node:net"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { speechReady, startSpeech, startSpotter } from "./program"

let home: string
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "plato-program-")))
  mkdirSync(join(home, "data"))
  vi.stubEnv("PLATO_DB_PATH", join(home, "data", "plato.db"))
  vi.stubEnv("PLATO_SPEECH", "")
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

const source = (f: string) => readFileSync(join("scripts/speech", f))
const pin = (name: string) =>
  new RegExp(`^${name}=(\\S+)$`, "m").exec(String(source("pins")))![1]

/** A probe where `fetch.sh` would have put the program and its model. */
function install(script: string) {
  const made = createHash("sha256")
    .update(source("hear.swift"))
    .update(pin("FRAMEWORK_SHA256"))
    .digest("hex")
  const folder = join(home, "speech", `hear-${made.slice(0, 16)}`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, "hear"), script)
  chmodSync(join(folder, "hear"), 0o755)
  const model = `model-${pin("MODEL_SHA256").slice(0, 16)}.bin`
  writeFileSync(join(home, "speech", model), "")
  return join(folder, "hear")
}

const run = (child: NonNullable<ReturnType<typeof startSpeech>>) => {
  let out = ""
  child.stdout!.on("data", (d) => (out += d))
  child.stdin!.end()
  return new Promise<string>((done) => child.on("close", () => done(out)))
}

describe("finding the speech program (D4, D22)", () => {
  it("is ready only with both the program and the model the pins name", () => {
    expect(speechReady()).toBe(false)
    expect(startSpeech("chat", "recording")).toBeNull()
    install("#!/bin/sh\n")
    expect(speechReady()).toBe(true)
    rmSync(
      join(home, "speech", `model-${pin("MODEL_SHA256").slice(0, 16)}.bin`)
    )
    expect(speechReady()).toBe(false)
  })
})

// The sandbox is the Mac's own.
describe.skipIf(process.platform !== "darwin")("the sandbox (D5)", () => {
  it("refuses a write and a connection that work without it", async () => {
    const server = createServer((socket) => socket.end()).listen(0, "127.0.0.1")
    await new Promise((done) => server.once("listening", done))
    const { port } = server.address() as AddressInfo
    // Not under the temporary folder, so that only the sandbox can refuse it.
    const written = join(homedir(), `.plato-probe-${process.pid}`)
    const probe = install(`#!/bin/bash
echo "model=$1"
(echo x >'${written}') 2>/dev/null && echo wrote || echo no-write
(exec 3<>/dev/tcp/127.0.0.1/${port}) 2>/dev/null && echo connected || echo no-connection
`)
    try {
      const plain = execFileSync(probe, ["m"], { encoding: "utf8" })
      expect(plain).toContain("wrote")
      expect(plain).toContain("connected")
      rmSync(written)

      const inside = await run(startSpeech("chat", "recording")!)
      expect(inside).toContain(`model=${join(home, "speech")}`)
      expect(inside).toContain("no-write")
      expect(inside).toContain("no-connection")

      // The one that listens for a voice, in the same sandbox (D100).
      const spoken = createHash("sha256").update(source("spoken.swift"))
      const folder = join(
        home,
        "speech",
        `spoken-${spoken.digest("hex").slice(0, 16)}`
      )
      mkdirSync(folder, { recursive: true })
      copyFileSync(probe, join(folder, "spoken"))
      chmodSync(join(folder, "spoken"), 0o755)
      const ears = await run(startSpotter("chat", "recording")!)
      expect(ears).toContain("no-write")
      expect(ears).toContain("no-connection")
    } finally {
      rmSync(written, { force: true })
      server.close()
    }
  })
})
