import { spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// The lock, the detached worker and last.json of scripts/server/plato.sh
// (tasks T006; plan: Server state; spec FR-003, FR-010). The script runs as
// `npm run server` runs it, through `bash -c`, with HOME a scratch folder and
// stand-ins for docker and git, which the deploy job does not call yet.
// PLATO_TEST_HOOKS=1 holds the worker while ~/.plato/test-hold exists.

const script = readFileSync("scripts/server/plato.sh", "utf8")

let home: string
let state: string
let env: NodeJS.ProcessEnv

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "plato-server-"))
  state = join(home, ".plato")
  const bin = join(home, "bin")
  mkdirSync(bin)
  for (const tool of ["docker", "git"]) {
    writeFileSync(join(bin, tool), "#!/bin/sh\nexit 0\n")
    chmodSync(join(bin, tool), 0o755)
  }
  env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    PLATO_TEST_HOOKS: "1",
  }
})

const workers: number[] = []
afterEach(() => {
  for (const pid of workers.splice(0)) kill(-pid, "SIGKILL")
  rmSync(home, { recursive: true, force: true })
})

function kill(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(pid, signal)
  } catch {}
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

type Last = { pid: number | null; result: string | null; commit: string }
const last = (): Last =>
  JSON.parse(readFileSync(join(state, "last.json"), "utf8")) as Last

/** Runs `plato.sh deploy <commit>` to the end. */
function deploy(commit: string) {
  const out = spawnSync("bash", ["-c", script, "plato", "deploy", commit], {
    env,
    encoding: "utf8",
  })
  return { code: out.status, out: out.stdout + out.stderr }
}

/**
 * Starts `plato.sh deploy <commit>` in its own process group, as an SSH
 * session would be, and resolves once its worker runs.
 */
async function start(commit: string) {
  const child = spawn("bash", ["-c", script, "plato", "deploy", commit], {
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let out = ""
  child.stdout.on("data", (d: Buffer) => (out += d.toString()))
  child.stderr.on("data", (d: Buffer) => (out += d.toString()))
  const ended = new Promise<number | null>((resolve) =>
    child.on("close", resolve)
  )
  const pid = await until(() => {
    if (!existsSync(join(state, "last.json"))) return null
    const run = last()
    return run.commit === commit ? run.pid : null
  })
  workers.push(pid)
  return { child, pid, ended, out: () => out }
}

async function until<T>(get: () => T | null, ms = 10_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const value = get()
    if (value !== null) return value
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((r) => setTimeout(r, 50))
  }
}

const hold = () => {
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, "test-hold"), "")
}
const release = () => rmSync(join(state, "test-hold"))

describe("plato.sh deploy", () => {
  it("records the run in last.json, which holds no secret", () => {
    const { code, out } = deploy("abc1234")
    // The deploy itself is T007–T009's.
    expect(code).toBe(1)
    expect(out).toContain(
      "The server can't deploy abc1234 yet; nothing changed."
    )
    expect(out).toContain("Not deployed.")
    const run = last()
    expect(run).toMatchObject({
      kind: "deploy",
      commit: "abc1234",
      setting: null,
      result: "Not deployed",
    })
    expect(run.pid).toBeGreaterThan(0)
    expect(Object.keys(run)).toEqual([
      "kind",
      "commit",
      "setting",
      "operator",
      "started",
      "pid",
      "result",
      "ended",
    ])
  })

  it("refuses a run while another runs, changing nothing (FR-003)", async () => {
    hold()
    const first = await start("aaa1111")
    const before = readFileSync(join(state, "last.json"), "utf8")
    const { code, out } = deploy("bbb2222")
    expect(code).toBe(1)
    expect(out).toMatch(
      /^Refused: the deploy of aaa1111 by .+, started .+, is still running; nothing changed\.$/m
    )
    expect(readFileSync(join(state, "last.json"), "utf8")).toBe(before)
    release()
    expect(await first.ended).toBe(1)
    expect(last()).toMatchObject({ commit: "aaa1111", result: "Not deployed" })
  })

  it("finishes the run when the connection drops (FR-010)", async () => {
    hold()
    const run = await start("aaa1111")
    // What a dropped SSH session sends its processes.
    kill(-run.child.pid!, "SIGHUP")
    kill(-run.child.pid!, "SIGKILL")
    await run.ended
    expect(alive(run.pid)).toBe(true)
    expect(last().result).toBeNull()
    release()
    await until(() => last().result)
    expect(last()).toMatchObject({ commit: "aaa1111", result: "Not deployed" })
    expect(readFileSync(join(state, "log"), "utf8")).toContain("Not deployed.")
  })

  it("reads a killed worker as Interrupted, blocking nothing (FR-003)", async () => {
    hold()
    const run = await start("aaa1111")
    // The worker leads its own session, as setsid starts it.
    kill(-run.pid, "SIGKILL")
    expect(await run.ended).toBe(1)
    expect(run.out()).toMatch(
      /^Interrupted: the deploy of aaa1111 by .+, ended without finishing\.$/m
    )
    expect(last()).toMatchObject({ commit: "aaa1111", result: null })
    release()
    const next = deploy("bbb2222")
    expect(next.out).not.toContain("Refused")
    expect(next.out).toMatch(/^Interrupted: the deploy of aaa1111 by /m)
    expect(last()).toMatchObject({ commit: "bbb2222", result: "Not deployed" })
  })

  it("runs the worker only under the lock", () => {
    const out = spawnSync("bash", ["-c", script, "plato", "worker", "deploy"], {
      env,
      encoding: "utf8",
    })
    expect(out.status).toBe(1)
    expect(out.stderr).toContain("The worker runs only from start_worker.")
  })
})
