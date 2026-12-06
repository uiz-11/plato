import { spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// scripts/server/plato.sh: the lock, the detached worker and last.json
// (tasks T006; plan: Server state; spec FR-003, FR-010), and the first deploy
// (T007; plan: First deploy; FR-006, FR-007, FR-014, FR-015). The script runs
// as `npm run server` runs it, through `bash -c`, with HOME a scratch folder
// and stand-ins for docker and git that log their calls. scripts/deploy-drill.sh
// runs it with the real ones. PLATO_TEST_HOOKS=1 holds the worker while
// ~/.plato/test-hold exists.

const script = readFileSync("scripts/server/plato.sh", "utf8")

let home: string
let state: string
let env: NodeJS.ProcessEnv

const SHA = "a".repeat(40)

// The `plato` container exists while ~/docker/plato does. STUB_UNHEALTHY=1
// makes the app exit at start-up. Each call goes to ~/calls.
const docker = `#!/bin/bash
echo "docker $*" >>"$HOME/calls"
c=$HOME/docker
case $1 in
  container) [ "$3" = plato ] || [ "$5" = plato ] || exit 1
    [ -e "$c/plato" ] || exit 1
    [ "$3" != -f ] || { [ -n "$STUB_UNHEALTHY" ] && echo "restarting 1" || echo "running 0"; } ;;
  build) cat >/dev/null ;;
  create) [ ! -e "$c/plato" ] || exit 1; mkdir -p "$c" && touch "$c/plato" && echo c0ffee ;;
  rm) [ "$3" = c0ffee ] && rm -f "$c/plato" ;;
  exec) [ -z "$STUB_UNHEALTHY" ] ;;
  logs) echo "app: exiting" ;;
esac
`
const git = `#!/bin/bash
echo "git $*" >>"$HOME/calls"
case $3 in
  rev-parse) [ "$4" != --git-dir ] || [ -d "$2" ] || exit 1
    [ "$4" != -q ] || echo ${SHA} ;;
  archive) echo tar ;;
esac
`

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "plato-server-"))
  state = join(home, ".plato")
  const bin = join(home, "bin")
  mkdirSync(bin)
  mkdirSync(join(home, "plato"))
  writeFileSync(join(bin, "docker"), docker)
  writeFileSync(join(bin, "git"), git)
  chmodSync(join(bin, "docker"), 0o755)
  chmodSync(join(bin, "git"), 0o755)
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

/** Runs `plato.sh deploy <commit>` to the end, with `input` on stdin. */
function deploy(commit: string, input = "") {
  const out = spawnSync("bash", ["-c", script, "plato", "deploy", commit], {
    env,
    input,
    encoding: "utf8",
  })
  return { code: out.status, out: out.stdout + out.stderr, stdout: out.stdout }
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

const settingsFile = () => join(home, "plato.env")
const calls = () => readFileSync(join(home, "calls"), "utf8")

describe("plato.sh deploy", () => {
  // Plato runs here, so each deploy is an upgrade, which T008 implements.
  beforeEach(() => {
    mkdirSync(join(home, "docker"))
    writeFileSync(join(home, "docker", "plato"), "")
    writeFileSync(settingsFile(), "PLATO_PASSCODE=x\n")
  })

  it("records the run in last.json, which holds no secret", () => {
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      "Plato already runs here, and the server can't upgrade it yet; nothing changed."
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

describe("plato.sh first deploy", () => {
  const settings = () => readFileSync(settingsFile(), "utf8")
  const passcode = () => /^PLATO_PASSCODE=(.*)$/m.exec(settings())![1]

  it("asks the time zone, generates secrets, and shows the passcode once (FR-014, FR-015)", () => {
    const { code, out, stdout } = deploy("abc1234", "Europe/Berlin\n")
    expect(code).toBe(0)
    expect(stdout).toMatch(/^plato:ask time-zone$/m)
    expect(settings()).toMatch(
      /^PLATO_PASSCODE=[0-9a-f]{32}\nPLATO_COOKIE_SECRET=[0-9a-f]{64}\nPLATO_TIME_ZONE=Europe\/Berlin\n$/
    )
    expect(statSync(settingsFile()).mode & 0o777).toBe(0o600)
    expect(out).toContain("Deployed.")
    expect(stdout).toContain(`Passcode: ${passcode()}\n`)
    expect(last()).toMatchObject({ commit: "abc1234", result: "Deployed" })
    // Only the attached operator sees a secret: not the log, the deploy
    // state, or any process's arguments.
    const secret = /^PLATO_COOKIE_SECRET=(.*)$/m.exec(settings())![1]
    for (const file of ["log", "last.json"])
      for (const value of [passcode(), secret])
        expect(readFileSync(join(state, file), "utf8")).not.toContain(value)
    for (const value of [passcode(), secret])
      expect(calls()).not.toContain(value)
  })

  it("builds the exact commit and runs it as the README does (FR-006, FR-007)", () => {
    deploy("abc1234", "UTC\n")
    const log = calls()
    expect(log).toContain(`git -C ${home}/plato fetch -q origin main`)
    expect(log).toContain(`git -C ${home}/plato archive ${SHA}`)
    expect(log).toContain(
      `docker build -q --build-arg PLATO_COMMIT=${SHA} -t plato:${SHA} -`
    )
    expect(log).toContain(
      `docker create --name plato --restart unless-stopped -p 3000:3000 -v plato-data:/data --env-file ${home}/plato.env plato:${SHA}`
    )
    expect(log).toContain("docker start c0ffee")
  })

  it("leaves nothing running when the app is not healthy, and a retry reuses the settings", () => {
    env.STUB_UNHEALTHY = "1"
    const failed = deploy("abc1234", "UTC\n")
    expect(failed.code).toBe(1)
    expect(failed.out).toContain(`plato:${SHA} is not healthy.`)
    expect(failed.out).toContain("  | app: exiting")
    expect(failed.out).toContain("Failed.")
    expect(failed.stdout).not.toContain("Passcode")
    expect(calls()).toContain("docker rm -f c0ffee")
    expect(existsSync(join(home, "docker", "plato"))).toBe(false)
    expect(last().result).toBe("Failed")

    const before = settings()
    delete env.STUB_UNHEALTHY
    // No input: a retry does not ask again.
    const retry = deploy("abc1234")
    expect(retry.code).toBe(0)
    expect(retry.stdout).not.toContain("plato:ask")
    expect(settings()).toBe(before)
    expect(retry.stdout).toContain(`Passcode: ${passcode()}\n`)
  })

  it("does not show the passcode again on a later deploy", () => {
    deploy("abc1234", "UTC\n")
    const next = deploy("abc1234")
    expect(next.stdout).not.toContain("Passcode")
  })

  it("never writes settings outside a first deploy (FR-016)", () => {
    mkdirSync(join(home, "docker"))
    writeFileSync(join(home, "docker", "plato"), "")
    const { stdout } = deploy("abc1234", "UTC\n")
    expect(stdout).not.toContain("plato:ask")
    expect(existsSync(settingsFile())).toBe(false)
  })

  it("changes nothing when Docker can't be reached", () => {
    writeFileSync(join(home, "bin", "docker"), "#!/bin/sh\nexit 1\n")
    const { code, out } = deploy("abc1234", "UTC\n")
    expect(code).toBe(1)
    expect(out).toMatch(/Docker can't be reached as .+; nothing changed\./)
    expect(existsSync(settingsFile())).toBe(false)
  })

  it("keeps settings already on the server (FR-004)", () => {
    const manual =
      "PLATO_PASSCODE=written-by-hand-passcode-1\nPLATO_COOKIE_SECRET=s\nPLATO_TIME_ZONE=UTC\n"
    writeFileSync(settingsFile(), manual)
    const { stdout } = deploy("abc1234")
    expect(stdout).not.toContain("plato:ask")
    expect(settings()).toBe(manual)
    expect(stdout).toContain("Passcode: written-by-hand-passcode-1\n")
  })

  it("changes nothing without a time zone, or with one that is not a plain name", () => {
    for (const input of ["", "UTC; rm -rf /\n", "../../etc\n"]) {
      const { code, out } = deploy("abc1234", input)
      expect(code).toBe(1)
      expect(out).toMatch(
        /No time-zone was given; nothing changed\.|Not a time zone: .*; nothing changed\./
      )
    }
    expect(existsSync(settingsFile())).toBe(false)
    expect(existsSync(join(state, "last.json"))).toBe(false)
  })

  it("changes nothing without the server's checkout", () => {
    rmSync(join(home, "plato"), { recursive: true })
    const { code, out } = deploy("abc1234", "UTC\n")
    expect(code).toBe(1)
    expect(out).toContain(`No checkout of Plato at ${home}/plato`)
    expect(existsSync(settingsFile())).toBe(false)
  })

  it("does not deploy a commit that is not on main", () => {
    writeFileSync(
      join(home, "bin", "git"),
      git.replace(
        "archive) echo tar ;;",
        "archive) echo tar ;;\n  merge-base) exit 1 ;;"
      )
    )
    const { code, out } = deploy("abc1234", "UTC\n")
    expect(code).toBe(1)
    expect(out).toContain("abc1234 is not a commit on main; nothing changed.")
    expect(out).toContain("Not deployed.")
    expect(calls()).not.toContain("docker build")
  })
})
