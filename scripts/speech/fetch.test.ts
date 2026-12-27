import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

// fetch.sh (v3.1 T001, decisions D4 and D5), with the Mac's commands stood in
// for, so that it runs on any machine: what is downloaded from where, what is
// left behind by a step that fails or is killed, and how the program is run.
// The real download, build and program are checked on a Mac.

let dir: string
let home: string
let repo: string
let bin: string

const sha = (data: string) => createHash("sha256").update(data).digest("hex")
const MODEL = "a model"
const FRAMEWORK = "a framework archive"
const SWIFT = "// hear"
const SPOKEN = "// spoken"

function stub(name: string, body: string) {
  writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`)
  chmodSync(join(bin, name), 0o755)
}

/** Ends the script that runs the stand-in, as a closed lid or a kill would. */
const KILL = "kill -9 $PPID; exit 1"

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "plato-speech-")))
  home = join(dir, "Plato")
  repo = join(dir, "repo")
  bin = join(dir, "bin")
  mkdirSync(bin)
  mkdirSync(join(repo, "scripts/mac"), { recursive: true })
  mkdirSync(join(repo, "scripts/speech"))
  mkdirSync(join(dir, "cache"))
  cpSync("scripts/mac/lib.sh", join(repo, "scripts/mac/lib.sh"))
  for (const f of ["fetch.sh", "profile.sb"])
    cpSync(join("scripts/speech", f), join(repo, "scripts/speech", f))
  writeFileSync(join(repo, "scripts/speech/hear.swift"), SWIFT)
  writeFileSync(join(repo, "scripts/speech/spoken.swift"), SPOKEN)
  writeFileSync(join(dir, "model"), MODEL)
  writeFileSync(join(dir, "framework"), FRAMEWORK)
  pins()

  stub("uname", "echo Darwin")
  stub("sysctl", "echo 1")
  stub("xcode-select", "exit 0")
  stub("getconf", `echo "${dir}/cache"`)
  // unzip -q <archive> <path inside>/* -d <folder>
  stub("unzip", `mkdir -p "$5/\${3%/*}" && echo binary >"$5/\${3%/*}/whisper"`)
  // xcrun --find swiftc | xcrun swiftc … -o <program>
  stub(
    "xcrun",
    `[ "$1" = --find ] && exit 0
out="\${@: -1}"
printf '#!/bin/bash\\ncat >"${dir}/heard"\\necho "$@" >"${dir}/args"\\nenv >"${dir}/env"\\n' >"$out"
chmod 755 "$out"`
  )
  // sandbox-exec -D <param> -p <profile> <program> <arguments>
  stub(
    "sandbox",
    `printf '%s\\n' "$2" "$4" >"${dir}/sandboxed"; shift 4; exec "$@"`
  )
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function pins(over: Record<string, string> = {}) {
  const all = {
    MODEL_URL: `file://${dir}/model`,
    MODEL_SIZE: "1624555275",
    MODEL_SHA256: sha(MODEL),
    FRAMEWORK_URL: `file://${dir}/framework`,
    FRAMEWORK_SIZE: "67242929",
    FRAMEWORK_SHA256: sha(FRAMEWORK),
    ...over,
  }
  writeFileSync(
    join(repo, "scripts/speech/pins"),
    Object.entries(all)
      .map(([k, v]) => `${k}=${v}\n`)
      .join("")
  )
}

const fetch = () =>
  spawnSync("bash", [join(repo, "scripts/speech/fetch.sh")], {
    env: {
      NODE_ENV: "test",
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      PLATO_MAC_HOME: home,
      PLATO_SPEECH_SANDBOX: join(bin, "sandbox"),
    },
    encoding: "utf8",
  })

const model = () => join(home, `speech/model-${sha(MODEL).slice(0, 16)}.bin`)
const program = (swift = SWIFT) =>
  join(home, `speech/hear-${sha(swift + sha(FRAMEWORK)).slice(0, 16)}`)
const spotter = () => join(home, `speech/spoken-${sha(SPOKEN).slice(0, 16)}`)
const whole = () => {
  expect(readFileSync(model(), "utf8")).toBe(MODEL)
  expect(readdirSync(program()).sort()).toEqual(["hear", "whisper.framework"])
  expect(readdirSync(spotter())).toEqual(["spoken"])
  expect(readdirSync(join(home, "speech")).sort()).toEqual(
    [program(), model(), spotter()].map((p) => p.split("/").at(-1)).sort()
  )
}

// The real curl waits for ever on a stalled download unless it is told not to.
it("gives up a download that stops coming", () => {
  const curl = spawnSync("which", ["curl"], { encoding: "utf8" }).stdout.trim()
  stub("curl", `echo "$*" >>"${dir}/curled"\nexec "${curl}" "$@"`)
  fetch()
  const asked = readFileSync(join(dir, "curled"), "utf8").trim().split("\n")
  expect(asked).toHaveLength(2)
  for (const one of asked)
    expect(one).toMatch(
      /--connect-timeout 30 --speed-limit 1000 --speed-time 60 /
    )
})

it("fetches the model and builds the program, each named by what it is made from", () => {
  const r = fetch()
  expect(r.status, r.stderr).toBe(0)
  expect(r.stderr).toContain("downloading 1691 MB")
  expect(r.stderr).toContain("voice input is ready")
  whole()
})

it("runs one second of silence in the sandbox, as Plato will start the program", () => {
  expect(fetch().status).toBe(0)
  const profile = readFileSync("scripts/speech/profile.sb", "utf8").trim()
  expect(readFileSync(join(dir, "sandboxed"), "utf8")).toBe(
    `METAL=${dir}/cache/com.apple.metal\n${profile}\n`
  )
  expect(readFileSync(join(dir, "args"), "utf8")).toBe(`${model()} --warm\n`)
  const heard = readFileSync(join(dir, "heard"))
  expect(
    heard.equals(Buffer.concat([Buffer.from("\n"), Buffer.alloc(32000)]))
  ).toBe(true)
  const env = readFileSync(join(dir, "env"), "utf8")
  expect(env).toContain("HOME=/var/empty\n")
  expect(env).not.toContain("PLATO_")
})

it("does not fetch what is there, and still runs the program", () => {
  expect(fetch().status).toBe(0)
  rmSync(join(dir, "model"))
  rmSync(join(dir, "framework"))
  rmSync(join(dir, "heard"))
  const r = fetch()
  expect(r.status, r.stderr).toBe(0)
  expect(r.stderr).not.toContain("downloading")
  expect(existsSync(join(dir, "heard"))).toBe(true)
  whole()
})

it("builds another program when its source changes, and keeps the one before", () => {
  expect(fetch().status).toBe(0)
  writeFileSync(join(repo, "scripts/speech/hear.swift"), "// changed")
  rmSync(join(dir, "model"))
  const r = fetch()
  expect(r.status, r.stderr).toBe(0)
  expect(r.stderr).toContain("downloading 67 MB")
  expect(existsSync(program())).toBe(true)
  expect(existsSync(program("// changed"))).toBe(true)
})

describe("a wrong checksum", () => {
  it("refuses the model", () => {
    writeFileSync(join(dir, "model"), "another model")
    const r = fetch()
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain("wrong checksum")
    expect(readdirSync(join(home, "speech"))).toEqual([])
  })

  it("refuses the framework", () => {
    writeFileSync(join(dir, "framework"), "another archive")
    const r = fetch()
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain("wrong checksum")
    expect(existsSync(program())).toBe(false)
  })
})

describe.each(["fails", "is killed"])("a fetch that %s", (how) => {
  const end = how === "fails" ? "exit 1" : KILL
  // Each leaves half of what it was making, then ends.
  const curl = (which: string) =>
    `case "$*" in *${which}) out="\${@: -2:1}"; echo half >"$out"; ${end} ;; esac
exec "${spawnSync("which", ["curl"], { encoding: "utf8" }).stdout.trim()}" "$@"`
  const steps: [string, string, string, boolean][] = [
    ["while the model downloads", "curl", curl("/model"), false],
    ["while the framework downloads", "curl", curl("/framework"), true],
    ["while it unpacks", "unzip", `mkdir -p "$5/half"; ${end}`, true],
    [
      "while it builds",
      "xcrun",
      `[ "$1" = --find ] && exit 0\necho half >"\${@: -1}"; ${end}`,
      true,
    ],
  ]

  it.each(steps)(
    "%s leaves nothing half there, and the next completes it",
    (_, name, body, hasModel) => {
      const real = existsSync(join(bin, name))
        ? readFileSync(join(bin, name), "utf8")
        : null
      stub(name, body)
      expect(fetch().status).not.toBe(0)
      expect(existsSync(model())).toBe(hasModel)
      expect(existsSync(program())).toBe(false)
      if (real) writeFileSync(join(bin, name), real)
      else rmSync(join(bin, name))
      const r = fetch()
      expect(r.status, r.stderr).toBe(0)
      whole()
    }
  )
})

it("adds the listener to a folder that has the rest, and downloads nothing", () => {
  expect(fetch().status).toBe(0)
  rmSync(spotter(), { recursive: true })
  rmSync(join(dir, "model"))
  rmSync(join(dir, "framework"))
  const r = fetch()
  expect(r.status, r.stderr).toBe(0)
  expect(r.stderr).not.toContain("downloading")
  whole()
})

it("is ready without the program that listens for a voice (D100)", () => {
  stub(
    "xcrun",
    `[ "$1" = --find ] && exit 0
case "$*" in *spoken.swift*) echo half >"\${@: -1}"; exit 1 ;; esac
printf '#!/bin/bash\\n' >"\${@: -1}"; chmod 755 "\${@: -1}"`
  )
  const r = fetch()
  expect(r.status, r.stderr).toBe(0)
  expect(r.stderr).toContain("could not build the program that listens")
  expect(r.stderr).toContain("voice input is ready")
  expect(readdirSync(join(home, "speech")).sort()).toEqual(
    [program(), model()].map((p) => p.split("/").at(-1)).sort()
  )
})

it("says so when the program does not run", () => {
  stub("sandbox", "exit 1")
  const r = fetch()
  expect(r.status).not.toBe(0)
  expect(r.stderr).toContain("the speech program does not run")
  expect(r.stderr).not.toContain("ready")
})

it.each([
  ["another system", "uname", "echo Linux"],
  ["an Intel Mac", "sysctl", "exit 1"],
])("on %s fetches nothing and says why", (_, name, body) => {
  stub(name, body)
  const r = fetch()
  expect(r.status).toBe(0)
  expect(r.stderr).toContain("needs a Mac with Apple silicon")
  expect(existsSync(home)).toBe(false)
})

it("without the Command Line Tools fetches nothing and says how to get them", () => {
  stub("xcode-select", "exit 2")
  const r = fetch()
  expect(r.status).not.toBe(0)
  expect(r.stderr).toContain("xcode-select --install")
  expect(existsSync(home)).toBe(false)
})
