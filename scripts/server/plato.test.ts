import { spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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

const OLD = "b".repeat(40)

// Each container is a file in ~/docker holding its image's commit; `c0ffee`
// is the ID `create` gives `plato`. The app in an image whose commit is
// STUB_UNHEALTHY exits at start-up; one whose commit is STUB_RESTARTED
// answers, but has restarted. STUB_FAILS=build, create, start-new (the new
// container), backup, restore, rm, stop or tag fails that step. STUB_IMAGES
// lists the tags of `plato` images, each image's ID its tag.
// STUB_UNLABELLED=1 gives images no commit label. STUB_RESTORE_REFUSES
// refuses to stage a backup whose path contains it, as for one a newer
// version migrated; the app in an image whose commit is STUB_UNREADABLE exits
// at start-up until a backup is staged, and one whose commit is STUB_CRASHING
// always exits (T009). STUB_PREVIOUS_RUNNING=1 runs plato-previous, as does
// starting it; a container of the commit STUB_STOPPED was stopped cleanly.
// Each call goes to ~/calls.
const docker = `#!/bin/bash
echo "docker $*" >>"$HOME/calls"
c=$HOME/docker
name=\${@: -1}
[ "$name" != c0ffee ] || name=plato
bad() { { [ -n "$STUB_UNHEALTHY" ] && [ "$(cat "$c/$1")" = "$STUB_UNHEALTHY" ]; } ||
  { [ -n "$STUB_CRASHING" ] && [ "$(cat "$c/$1")" = "$STUB_CRASHING" ]; } ||
  { [ -n "$STUB_UNREADABLE" ] && [ "$(cat "$c/$1")" = "$STUB_UNREADABLE" ] && [ ! -e "$HOME/staged" ]; }; }
case $1 in
  container) [ -e "$c/$name" ] || exit 1
    case $4 in
      *State.Status*) if [ "$name" = plato-previous ] && [ ! -e "$HOME/previous-started" ]; then st="exited 0"
          [ -z "$STUB_PREVIOUS_RUNNING" ] || st="running 0"
        elif bad "$name"; then st="restarting 1"
        elif [ "$(cat "$c/$name")" = "$STUB_RESTARTED" ]; then st="running 2"
        else st="running 0"; fi
        [ -z "$STUB_STOPPED" ] || [ "$(cat "$c/$name")" != "$STUB_STOPPED" ] || st="exited 0"
        case $4 in *RestartCount* | *ExitCode*) echo "$st" ;; *) echo "\${st% *}" ;; esac ;;
      *revision*) [ -n "$STUB_UNLABELLED" ] && echo "<no value>" || cat "$c/$name" ;;
      *.Image*) echo "sha256:$(cat "$c/$name")" ;;
    esac ;;
  build) cat >/dev/null; [ "$STUB_FAILS" != build ] ;;
  create) [ "$STUB_FAILS" != create ] && [ ! -e "$c/plato" ] || exit 1; mkdir -p "$c"; echo "\${name#plato:}" >"$c/plato"; echo c0ffee ;;
  start | stop) [ "$STUB_FAILS" != "$1" ] && [ -e "$c/$name" ] &&
    { [ "$STUB_FAILS" != start-new ] || [ "$2" != c0ffee ]; } || exit 1
    [ "$name" != plato-previous ] || { [ "$1" = start ] && touch "$HOME/previous-started" || rm -f "$HOME/previous-started"; } ;;
  rename) [ -e "$c/$2" ] && [ ! -e "$c/$3" ] && mv "$c/$2" "$c/$3" && rm -f "$HOME/previous-started" ;;
  rm) [ "$STUB_FAILS" != rm ] || exit 1; rm -f "$c/$name" ;;
  exec) [ -e "$c/$2" ] && ! bad "$2" ;;
  run) case $* in
      *db-backup*) [ "$STUB_FAILS" != backup ] || { echo "Backup failed: disk full"; exit 1; }
        echo "Backed up" ;;
      *db-restore*) [ "$STUB_FAILS" != restore ] || { echo "Restore failed"; exit 1; }
        [ -z "$STUB_RESTORE_REFUSES" ] || [[ $* != *"$STUB_RESTORE_REFUSES"* ]] ||
          { echo "Restore failed: plato.db was migrated by a newer version of Plato than this one"; exit 1; }
        touch "$HOME/staged"; echo "Staged" ;;
    esac ;;
  logs) if [ -n "$STUB_UNREADABLE" ] && [ ! -e "$HOME/staged" ]; then
      echo "Database migration failed at start-up: Error: plato.db was migrated by a newer version of Plato than this one"
    else echo "app: exiting"; fi ;;
  tag) [ "$STUB_FAILS" != tag ] ;;
  image) [ "$2" != ls ] || for t in $STUB_IMAGES; do echo "$t sha256:$t"; done ;;
esac
`
const git = `#!/bin/bash
echo "git $*" >>"$HOME/calls"
case $3 in
  rev-parse) [ "$4" != --git-dir ] || [ -d "$2" ] || exit 1
    [ "$4" != -q ] || { [ ! -e "$HOME/unfetched" ] && echo ${SHA}; } ;;
  fetch) rm -f "$HOME/unfetched" ;;
  archive) echo tar ;;
  merge-base) [ ! -e "$HOME/off-main" ] ;;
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

type Last = {
  pid: number | null
  result: string | null
  commit: string
  previous: string | null
}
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
  // Plato runs OLD here, so each deploy is an upgrade.
  beforeEach(() => {
    mkdirSync(join(home, "docker"))
    writeFileSync(join(home, "docker", "plato"), OLD)
    writeFileSync(settingsFile(), "PLATO_PASSCODE=x\n")
  })

  it("records the run in last.json, which holds no secret", () => {
    const { code, out } = deploy("abc1234")
    expect(code).toBe(0)
    expect(out).toContain("Deployed.")
    const run = last()
    expect(run).toMatchObject({
      kind: "deploy",
      commit: "abc1234",
      previous: OLD,
      setting: null,
      result: "Deployed",
    })
    expect(run.pid).toBeGreaterThan(0)
    expect(Object.keys(run)).toEqual([
      "kind",
      "commit",
      "previous",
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
    expect(await first.ended).toBe(0)
    expect(last()).toMatchObject({ commit: "aaa1111", result: "Deployed" })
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
    expect(last()).toMatchObject({ commit: "aaa1111", result: "Deployed" })
    expect(readFileSync(join(state, "log"), "utf8")).toContain("Deployed.")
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
    // Its report, cut short before it found the running commit.
    expect(run.out()).toContain("Commit: aaa1111\nPrevious: unknown\n")
    expect(last()).toMatchObject({ commit: "aaa1111", result: null })
    release()
    const next = deploy("bbb2222")
    expect(next.out).not.toContain("Refused")
    expect(next.out).toMatch(/^Interrupted: the deploy of aaa1111 by /m)
    expect(last()).toMatchObject({ commit: "bbb2222", result: "Deployed" })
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
    env.STUB_UNHEALTHY = SHA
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

  it("shows the passcode at the next run when a first deploy was cut short after it started the app", () => {
    // What a first deploy killed during its health check leaves.
    writeFileSync(
      settingsFile(),
      "PLATO_PASSCODE=cut-short-passcode-0001\nPLATO_COOKIE_SECRET=s\nPLATO_TIME_ZONE=UTC\n"
    )
    mkdirSync(join(home, "docker"))
    writeFileSync(join(home, "docker", "plato"), SHA)
    mkdirSync(state)
    writeFileSync(join(state, "passcode-unshown"), "")
    const { code, stdout } = deploy("abc1234")
    expect(code).toBe(0)
    expect(stdout).toContain("Already running.")
    expect(stdout).toContain("Passcode: cut-short-passcode-0001\n")
    expect(existsSync(join(state, "passcode-unshown"))).toBe(false)
    expect(deploy("abc1234").stdout).not.toContain("Passcode")
  })

  it("never shows the passcode later when the first deploy's connection dropped", async () => {
    writeFileSync(
      settingsFile(),
      "PLATO_PASSCODE=dropped-passcode-00001\nPLATO_COOKIE_SECRET=s\nPLATO_TIME_ZONE=UTC\n"
    )
    hold()
    const run = await start("abc1234")
    kill(-run.child.pid!, "SIGKILL")
    await run.ended
    release()
    await until(() => last().result)
    expect(last().result).toBe("Deployed")
    expect(existsSync(join(state, "passcode-unshown"))).toBe(false)
    expect(deploy("abc1234").stdout).not.toContain("Passcode")
  })

  it("does not show the passcode again on a later deploy", () => {
    deploy("abc1234", "UTC\n")
    const next = deploy("abc1234")
    expect(next.stdout).not.toContain("Passcode")
  })

  it("never writes settings outside a first deploy (FR-016)", () => {
    mkdirSync(join(home, "docker"))
    writeFileSync(join(home, "docker", "plato"), OLD)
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

describe("plato.sh upgrade", () => {
  // Plato runs OLD here with settings; deploys name the commit SHA (T008;
  // plan: Deploy; spec US2, FR-006, FR-008, FR-011, FR-012, FR-016).
  const settings =
    "PLATO_PASSCODE=x\nPLATO_COOKIE_SECRET=y\nPLATO_TIME_ZONE=UTC\n"
  const container = (name: string) => join(home, "docker", name)
  beforeEach(() => {
    mkdirSync(join(home, "docker"))
    writeFileSync(container("plato"), OLD)
    writeFileSync(settingsFile(), settings)
  })

  /** The index of the first logged call containing `text`; -1 if none. */
  const at = (text: string) =>
    calls()
      .split("\n")
      .findIndex((line) => line.includes(text))

  it("builds before it stops the app, backs up, then runs the new version (FR-006, FR-008)", () => {
    const { code, out, stdout } = deploy("abc1234")
    expect(code).toBe(0)
    const order = [
      `docker build -q --build-arg PLATO_COMMIT=${SHA} -t plato:${SHA} -`,
      "docker stop plato",
      "docker rename plato plato-previous",
      `docker run --rm --network none -v plato-data:/data --env-file ${home}/plato.env sha256:${OLD} node scripts/db-backup.ts /data/backups/pre-deploy-`,
      `docker create --name plato --restart unless-stopped -p 3000:3000 -v plato-data:/data --env-file ${home}/plato.env plato:${SHA}`,
      "docker start c0ffee",
      "docker rm plato-previous",
      // Pruning, only once the deploy succeeded (FR-012).
      " /data/backups pre-deploy-",
    ].map(at)
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(calls()).toMatch(
      /db-backup\.ts \/data\/backups\/pre-deploy-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/m
    )
    expect(out).toMatch(/^The app was unavailable for \d+s\.$/m)
    expect(existsSync(container("plato-previous"))).toBe(false)
    expect(readFileSync(container("plato"), "utf8").trim()).toBe(SHA)
    // The final report (US2 scenario 5).
    expect(stdout).toContain(`Commit: ${SHA}\nPrevious: ${OLD}\nDeployed.\n`)
    expect(last()).toMatchObject({ previous: OLD, result: "Deployed" })
  })

  it("pins the previous version's image before the build moves its tag (FR-011)", () => {
    writeFileSync(container("plato"), SHA)
    env.STUB_UNHEALTHY = SHA
    deploy("abc1234")
    const order = [
      `docker tag sha256:${SHA} plato:previous`,
      `docker build -q --build-arg PLATO_COMMIT=${SHA} -t plato:${SHA} -`,
      `sha256:${SHA} node scripts/db-backup.ts`,
      `sha256:${SHA} node scripts/db-restore.ts`,
    ].map(at)
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it("changes nothing when the previous version's image can't be pinned", () => {
    env.STUB_FAILS = "tag"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      "The previous version's image could not be inspected or pinned; nothing changed."
    )
    expect(calls()).not.toContain("docker build")
  })

  it("changes no setting and asks nothing (FR-016)", () => {
    const { stdout } = deploy("abc1234")
    expect(stdout).not.toContain("plato:ask")
    expect(stdout).not.toContain("Passcode")
    expect(readFileSync(settingsFile(), "utf8")).toBe(settings)
  })

  it("changes nothing when the chosen commit already runs healthy (US2 scenario 4)", () => {
    writeFileSync(container("plato"), SHA)
    const { code, out } = deploy("abc1234")
    expect(code).toBe(0)
    expect(out).toContain(
      `plato:${SHA} already runs and is healthy; nothing changed.`
    )
    expect(out).toContain(`Commit: ${SHA}\nPrevious: ${SHA}\nAlready running.`)
    expect(calls()).not.toContain("docker build")
    expect(calls()).not.toContain("docker stop")
  })

  it("changes nothing when the running commit reaches the checkout only with the fetch", () => {
    writeFileSync(container("plato"), SHA)
    writeFileSync(join(home, "unfetched"), "")
    const { code, out } = deploy("abc1234")
    expect(code).toBe(0)
    expect(out).toContain(`Fetching main into ${home}/plato.`)
    expect(out).toContain("Already running.")
    expect(calls()).not.toContain("docker build")
    expect(calls()).not.toContain("docker stop")
  })

  it("upgrades an unhealthy app running the chosen commit", () => {
    writeFileSync(container("plato"), SHA)
    env.STUB_UNHEALTHY = SHA
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).not.toContain("already runs")
    expect(calls()).toContain("docker stop plato")
    expect(calls()).toContain(`docker build -q --build-arg PLATO_COMMIT=${SHA}`)
    expect(out).toContain(`plato:${SHA} is not healthy.`)
  })

  it("upgrades an app running the chosen commit that has crashed since it started", () => {
    writeFileSync(container("plato"), SHA)
    env.STUB_RESTARTED = SHA
    const { out } = deploy("abc1234")
    expect(out).not.toContain("already runs")
    expect(calls()).toContain("docker stop plato")
  })

  it("checks a running commit is on main before it reads Already running", () => {
    writeFileSync(container("plato"), SHA)
    writeFileSync(join(home, "off-main"), "")
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(`Fetching main into ${home}/plato.`)
    expect(out).toContain("abc1234 is not a commit on main; nothing changed.")
    expect(out).not.toContain("Already running")
    expect(calls()).not.toContain("docker stop")
  })

  it("never stops the app when the image fails to build", () => {
    env.STUB_FAILS = "build"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain("The image did not build; nothing changed.")
    expect(out).toContain("Not deployed.")
    expect(calls()).not.toContain("docker stop")
  })

  it("starts the previous version again when the backup fails (US3 scenario 3)", () => {
    env.STUB_FAILS = "backup"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain("  | Backup failed: disk full")
    expect(out).toContain(
      "The backup failed, so the previous version starts again with its data unchanged."
    )
    expect(out).toContain("Not deployed.")
    expect(calls()).toContain("docker rename plato-previous plato")
    expect(calls()).not.toContain("docker create")
    expect(readFileSync(container("plato"), "utf8").trim()).toBe(OLD)
    expect(existsSync(container("plato-previous"))).toBe(false)
  })

  it("puts the previous version back on the backup when the new one is not healthy (FR-009)", () => {
    env.STUB_UNHEALTHY = SHA
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(`plato:${SHA} is not healthy.`)
    expect(
      at(`sha256:${OLD} node scripts/db-restore.ts /data/backups/pre-deploy-`)
    ).toBeLessThan(at("docker rename plato-previous plato"))
    // Started before the rename, so a power loss between the two still
    // leaves plato-previous for the next deploy.
    expect(at("docker start plato-previous")).toBeLessThan(
      at("docker rename plato-previous plato")
    )
    expect(out).toContain("Rolled back.")
    expect(readFileSync(container("plato"), "utf8").trim()).toBe(OLD)
    // A failed deploy prunes no pre-deploy backup.
    expect(calls()).not.toContain(" /data/backups pre-deploy-")
  })

  it("leaves the previous version stopped when the backup can't be staged", () => {
    env.STUB_UNHEALTHY = SHA
    env.STUB_FAILS = "restore"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toMatch(
      /The backup could not be staged, so the previous version stays stopped as plato-previous\. Restore \/data\/backups\/pre-deploy-\S+ by hand\./
    )
    expect(out).toContain("App down.")
    expect(calls()).not.toContain("docker rename plato-previous plato")
    expect(existsSync(container("plato-previous"))).toBe(true)
  })

  it("stages no backup while the unhealthy new version can't be removed", () => {
    env.STUB_UNHEALTHY = SHA
    env.STUB_FAILS = "rm"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toMatch(
      new RegExp(
        `plato:${SHA} could not be removed, so the previous version stays stopped as plato-previous\\. Remove plato, then restore /data/backups/pre-deploy-\\S+ by hand\\.`
      )
    )
    expect(out).toContain("App down.")
    expect(calls()).not.toContain("db-restore")
    expect(calls()).not.toContain("docker rename plato-previous plato")
  })

  it("keeps the new and previous images, and leaves other tags alone (FR-011, FR-012)", () => {
    const stale = "c".repeat(40)
    env.STUB_IMAGES = `${SHA} ${OLD} ${stale} ci latest`
    const { out } = deploy("abc1234")
    expect(calls()).toContain(`docker image rm plato:${stale}`)
    expect(out).toContain(`Removed the image plato:${stale}.`)
    for (const tag of [SHA, OLD, "ci", "latest"])
      expect(calls()).not.toContain(`docker image rm plato:${tag}`)
  })

  it("keeps the 5 newest pre-deploy backups (FR-012)", () => {
    // The pruning the backup container runs, here on a scratch folder.
    const prune = /^prune_backups='([\s\S]*?)'$/m.exec(script)
    expect(prune).not.toBeNull()
    const dir = join(home, "backups")
    mkdirSync(dir)
    const names = ["plato-2026-01-01T00-00-00-000Z"]
    for (let day = 1; day <= 7; day++)
      names.push(`pre-deploy-2026-01-0${day}T00-00-00Z`)
    for (const name of names) mkdirSync(join(dir, name))
    const run = (keep: string) =>
      spawnSync("node", ["-e", prune![1], dir, keep], { encoding: "utf8" })
    expect(run(names[7]).status).toBe(0)
    expect(readdirSync(dir).sort()).toEqual([
      "plato-2026-01-01T00-00-00-000Z",
      ...names.slice(3),
    ])
    // The one just made stays, even if a clock set back sorts it first.
    const early = "pre-deploy-2025-12-31T00-00-00Z"
    mkdirSync(join(dir, early))
    expect(run(early).status).toBe(0)
    expect(readdirSync(dir).sort()).toEqual([
      "plato-2026-01-01T00-00-00-000Z",
      early,
      ...names.slice(4),
    ])
  })

  it("marks plato-previous stale when a successful deploy can't remove it", () => {
    env.STUB_FAILS = "rm"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(0)
    expect(out).toContain(
      "plato-previous could not be removed; the next deploy removes it."
    )
    expect(existsSync(join(state, "previous-stale"))).toBe(true)
  })

  it("removes a plato-previous that a successful deploy could not remove, even after an interrupted run", () => {
    writeFileSync(container("plato-previous"), OLD)
    writeFileSync(container("plato"), SHA)
    mkdirSync(state)
    writeFileSync(join(state, "previous-stale"), "")
    // A run since then was interrupted before it changed any container.
    writeFileSync(
      join(state, "last.json"),
      '{\n  "kind": "deploy",\n  "commit": "abc1234",\n  "result": null\n}\n'
    )
    const { code, out } = deploy("abc1234")
    expect(code).toBe(0)
    expect(out).toContain(
      "Removing plato-previous, which the last deploy could not remove."
    )
    expect(out).toContain("Already running.")
    expect(calls()).toContain("docker rm -f plato-previous")
    expect(calls()).not.toContain("docker rm -f plato\n")
    expect(existsSync(container("plato"))).toBe(true)
    expect(existsSync(join(state, "previous-stale"))).toBe(false)
  })

  it("upgrades from a plato-previous an earlier deploy left, removing its plato", () => {
    // The earlier deploy stopped OLD and started SHA, which still runs.
    writeFileSync(container("plato-previous"), OLD)
    writeFileSync(container("plato"), SHA)
    const { code, out, stdout } = deploy("abc1234")
    expect(code).toBe(0)
    expect(out).toContain(
      "plato-previous is left from an earlier deploy, so it is the previous version."
    )
    // Not Already running: SHA was never found healthy by a deploy.
    const order = [
      "docker build",
      "docker rm -f plato",
      `sha256:${OLD} node scripts/db-backup.ts`,
      "docker create",
      "docker rm plato-previous",
    ].map(at)
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(calls()).not.toContain("docker rename")
    expect(stdout).toContain(`Previous: ${OLD}\nDeployed.`)
    expect(existsSync(container("plato-previous"))).toBe(false)
  })

  it("changes nothing when a left plato-previous can't be stopped", () => {
    writeFileSync(container("plato-previous"), OLD)
    writeFileSync(container("plato"), SHA)
    env.STUB_FAILS = "stop"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      "plato-previous could not be stopped; nothing changed."
    )
    expect(calls()).not.toContain("docker rm -f plato\n")
    expect(calls()).not.toContain("db-backup")
    expect(existsSync(container("plato"))).toBe(true)
  })

  for (const step of ["create", "start-new"])
    it(`starts the previous version again, unrestored, when the new one can't ${step === "create" ? "be created" : "start"}`, () => {
      env.STUB_FAILS = step
      const { code, out } = deploy("abc1234")
      expect(code).toBe(1)
      expect(out).toContain(
        `plato:${SHA} could not be created and started, so the previous version starts again with its data unchanged.`
      )
      expect(out).toContain("Not deployed.")
      expect(calls()).not.toContain("db-restore")
      expect(readFileSync(container("plato"), "utf8").trim()).toBe(OLD)
      expect(existsSync(container("plato-previous"))).toBe(false)
    })

  it("keeps the previous image when it has no commit label (FR-011)", () => {
    env.STUB_UNLABELLED = "1"
    const stale = "c".repeat(40)
    env.STUB_IMAGES = `${SHA} ${OLD} ${stale}`
    const { code } = deploy("abc1234")
    expect(code).toBe(0)
    expect(last().previous).toBe("unknown")
    expect(calls()).toContain(`docker image rm plato:${stale}`)
    expect(calls()).not.toContain(`docker image rm plato:${OLD}`)
  })

  it("says so when main can't be fetched", () => {
    writeFileSync(
      join(home, "bin", "git"),
      git.replace("fetch) rm -f", "fetch) exit 1; rm -f")
    )
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      `main could not be fetched into ${home}/plato; nothing changed.`
    )
    expect(out).not.toContain("is not a commit on main")
    expect(calls()).not.toContain("docker build")
  })
})

describe("plato.sh rollback after a deploy cut short", () => {
  // A deploy cut short stopped OLD as plato-previous, backed up EARLY, and
  // started NEWER, which may have migrated the data (T009; spec FR-009,
  // FR-013, Edge Cases). Deploys name the commit SHA.
  const NEWER = "c".repeat(40)
  const EARLY = "/data/backups/pre-deploy-early"
  const container = (name: string) => join(home, "docker", name)
  const record = () => join(state, "pre-deploy-backup")
  beforeEach(() => {
    mkdirSync(join(home, "docker"))
    writeFileSync(container("plato-previous"), OLD)
    writeFileSync(container("plato"), NEWER)
    writeFileSync(
      settingsFile(),
      "PLATO_PASSCODE=x\nPLATO_COOKIE_SECRET=y\nPLATO_TIME_ZONE=UTC\n"
    )
    mkdirSync(state)
    writeFileSync(record(), `${EARLY}\n`)
    // NEWER exits at start-up on the data it migrated, so it never served.
    env.STUB_CRASHING = NEWER
  })

  it("keeps the data a newer version served since, ending App down", () => {
    delete env.STUB_CRASHING
    env.STUB_UNHEALTHY = SHA
    env.STUB_RESTORE_REFUSES = "pre-deploy-"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      `as it holds data plato:${NEWER} migrated and served since the deploy that was cut short`
    )
    expect(out).toContain(`Deploy ${NEWER} again to serve that data`)
    expect(out).toContain("App down.")
    expect(calls()).not.toContain(`db-restore.ts ${EARLY}`)
    // It served, so it shuts down cleanly before the backup.
    expect(calls()).toContain("docker stop plato\n")
    // This run's backup holds what NEWER migrated, so it is not recorded.
    expect(existsSync(record())).toBe(false)
  })

  it("takes a newer version stopped cleanly since as one that served", () => {
    delete env.STUB_CRASHING
    env.STUB_STOPPED = NEWER
    env.STUB_UNHEALTHY = SHA
    env.STUB_RESTORE_REFUSES = "pre-deploy-"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(`Deploy ${NEWER} again to serve that data`)
    expect(calls()).not.toContain(`db-restore.ts ${EARLY}`)
  })

  const at = (text: string) =>
    calls()
      .split("\n")
      .findIndex((line) => line.includes(text))

  it("restores the backup from before the newer version ran when the previous version refuses this run's", () => {
    env.STUB_UNHEALTHY = SHA
    // Every backup this run takes is timestamped pre-deploy-2…
    env.STUB_RESTORE_REFUSES = "pre-deploy-2"
    const { code, out, stdout } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      "  | Restore failed: plato.db was migrated by a newer version of Plato than this one"
    )
    expect(out).toContain(
      `So it restores ${EARLY} instead, from before the deploy that was cut short started a newer version.`
    )
    expect(
      at(`sha256:${OLD} node scripts/db-restore.ts ${EARLY}`)
    ).toBeLessThan(at("docker rename plato-previous plato"))
    expect(stdout).toContain(`Previous: ${OLD}\nRolled back.`)
    // Killed, not stopped: a clean stop would read as served (D2).
    expect(calls()).not.toContain("docker stop plato\n")
    expect(readFileSync(container("plato"), "utf8").trim()).toBe(OLD)
    // plato-previous is gone, so the record is too.
    expect(existsSync(record())).toBe(false)
  })

  it("restores this run's backup when the previous version can read it", () => {
    env.STUB_UNHEALTHY = SHA
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain("Rolled back.")
    expect(calls()).not.toContain(`db-restore.ts ${EARLY}`)
  })

  it("starts the previous version on that backup when it refuses the data left (backup failed)", () => {
    env.STUB_FAILS = "backup"
    env.STUB_UNREADABLE = OLD
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      `The previous version is not healthy on the data the deploy that was cut short left, so it restores ${EARLY}, from before that deploy started a newer version.`
    )
    // Restored as plato-previous, renamed last, so a power loss meanwhile
    // leaves the record for the next deploy.
    const order = [
      "docker stop plato-previous",
      `db-restore.ts ${EARLY}`,
      "docker rename plato-previous plato",
    ].map((text) =>
      calls()
        .split("\n")
        .findLastIndex((l) => l.includes(text))
    )
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // The data changed, so not Not deployed.
    expect(out).toContain("Rolled back.")
    expect(readFileSync(container("plato"), "utf8").trim()).toBe(OLD)
  })

  it("restores no earlier backup when the previous version fails for another reason", () => {
    env.STUB_FAILS = "backup"
    env.STUB_UNHEALTHY = OLD
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      "The previous version, as plato, is not healthy either."
    )
    expect(out).toContain("App down.")
    expect(calls()).not.toContain(`db-restore.ts ${EARLY}`)
  })

  it("restores no earlier backup when this run's can't be staged for another reason", () => {
    env.STUB_UNHEALTHY = SHA
    env.STUB_FAILS = "restore"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain("The backup could not be staged")
    expect(out).toContain("App down.")
    expect(calls()).not.toContain(`db-restore.ts ${EARLY}`)
  })

  it("ends App down when the earlier backup can't be staged either", () => {
    env.STUB_UNHEALTHY = SHA
    env.STUB_RESTORE_REFUSES = "pre-deploy-"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain(
      `Neither backup could be staged, so the previous version stays stopped as plato-previous. Restore ${EARLY} by hand.`
    )
    expect(out).toContain("App down.")
    // plato-previous is still the previous version, so the record stays.
    expect(readFileSync(record(), "utf8").trim()).toBe(EARLY)
  })

  it("keeps the first backup since plato-previous stopped, or records this run's", () => {
    env.STUB_UNHEALTHY = SHA
    env.STUB_FAILS = "restore"
    deploy("abc1234")
    expect(readFileSync(record(), "utf8").trim()).toBe(EARLY)
    rmSync(record())
    deploy("abc1234")
    expect(readFileSync(record(), "utf8")).toMatch(
      /^\/data\/backups\/pre-deploy-\d{4}-\S+Z\n$/
    )
  })

  it("drops the record when the left plato-previous ran since", () => {
    env.STUB_PREVIOUS_RUNNING = "1"
    env.STUB_UNHEALTHY = SHA
    env.STUB_RESTORE_REFUSES = "pre-deploy-2"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain("The backup could not be staged")
    expect(calls()).not.toContain(`db-restore.ts ${EARLY}`)
    // It read the data, so this run's backup is the one from before.
    expect(readFileSync(record(), "utf8")).toMatch(
      /^\/data\/backups\/pre-deploy-\d{4}-\S+Z\n$/
    )
  })

  it("records no backup taken after a newer version ran without a record", () => {
    rmSync(record())
    env.STUB_UNHEALTHY = SHA
    env.STUB_FAILS = "restore"
    deploy("abc1234")
    expect(existsSync(record())).toBe(false)
  })

  it("ignores a record without a left plato-previous", () => {
    rmSync(container("plato-previous"))
    writeFileSync(container("plato"), OLD)
    env.STUB_UNHEALTHY = SHA
    env.STUB_RESTORE_REFUSES = "pre-deploy-2"
    const { code, out } = deploy("abc1234")
    expect(code).toBe(1)
    expect(out).toContain("The backup could not be staged")
    expect(out).toContain("App down.")
    expect(calls()).not.toContain(EARLY)
    expect(readFileSync(record(), "utf8")).not.toContain(EARLY)
  })

  it("clears the record once a deploy succeeds", () => {
    const { code } = deploy("abc1234")
    expect(code).toBe(0)
    expect(existsSync(record())).toBe(false)
  })
})
