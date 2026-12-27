import { execFileSync, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  statSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { MIN_PASSCODE_LENGTH } from "@/lib/auth/config"
import { removeOldCopies } from "@/lib/upgrade/courses"

// The launcher and the release and upgrade scripts (v1.6 T002, D10 to D22),
// without launchd: `run.sh` runs once per "start", as launchd would restart
// it, with a stub for node. `service.sh` and launchd run on a Mac (the PR).

const MAC = join(process.cwd(), "scripts/mac")
let dir: string
let home: string
let repo: string
let bin: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "plato-mac-")))
  home = join(dir, "Plato")
  repo = join(dir, "repo")
  bin = join(dir, "bin")
  mkdirSync(bin)
  // A stub node: records where it runs and what it was given, then exits.
  writeFileSync(
    join(bin, "node"),
    `#!/bin/bash
# keep-releases.ts is real (D168); a test makes it fail with KEEP_FAILS.
case "$1" in
  *keep-releases.ts)
    [ -n "$KEEP_FAILS" ] && { echo "boom" >&2; exit 1; }
    exec "$REAL_NODE" "$@" ;;
esac
echo "$(pwd -P) $HOSTNAME $PORT $PLATO_SERVICE $PLATO_DB_PATH $PLATO_PASSCODE" >> "$PLATO_MAC_HOME/started"
`
  )
  chmodSync(join(bin, "node"), 0o755)
  // A fixture checkout with what a built release is copied from.
  mkdirSync(join(repo, ".next/standalone"), { recursive: true })
  mkdirSync(join(repo, "lib/db"), { recursive: true })
  mkdirSync(join(repo, "scripts"), { recursive: true })
  writeFileSync(join(repo, ".next/standalone/server.js"), "// server")
  for (const f of [
    "lib/db/files.ts",
    "scripts/db-backup.ts",
    "scripts/db-restore.ts",
  ])
    writeFileSync(join(repo, f), "// " + f)
  // What voice input needs, stood in for; scripts/speech has its own tests.
  mkdirSync(join(repo, "scripts/speech"))
  writeFileSync(
    join(repo, "scripts/speech/fetch.sh"),
    `#!/bin/bash
echo "fetched; next: $([ -L "$PLATO_MAC_HOME/next" ] && echo staged || echo none)" >> "${dir}/speech.log"
[ -z "$SPEECH_FAILS" ]
`
  )
  writeFileSync(join(repo, ".gitignore"), ".next\n")
  git("init", "-q")
  git("add", "-A")
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const git = (...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim()

function env(extra: Record<string, string> = {}) {
  return {
    PATH: `${bin}:${process.env.PATH}`,
    PLATO_MAC_HOME: home,
    PLATO_MAC_SOURCE: repo,
    PLATO_MAC_SKIP_BUILD: "1",
    PLATO_MAC_PORT: "3999",
    // Never the real label: a test that reached `launchctl` would load a job
    // in the real user's session.
    PLATO_MAC_LABEL: "local.plato.mactest",
    PLATO_NODE: join(bin, "node"),
    REAL_NODE: process.execPath,
    HOME: dir,
    NODE_ENV: "test" as const,
    ...extra,
  }
}

function sh(script: string, extra: Record<string, string> = {}) {
  return spawnSync("bash", [join(MAC, script)], {
    env: env(extra),
    encoding: "utf8",
  })
}

/** The Plato folder as `install` leaves it, running release `a`. */
function installed() {
  mkdirSync(join(home, "data/credentials"), { recursive: true })
  mkdirSync(join(home, "data/backups/plato-1"), { recursive: true })
  mkdirSync(join(home, "releases/a"), { recursive: true })
  writeFileSync(join(home, "data/plato.db"), "db1")
  writeFileSync(join(home, "data/plato.db-wal"), "wal1")
  writeFileSync(join(home, "data/plato.lock"), "lock")
  writeFileSync(join(home, "data/credentials/x"), "secret")
  writeFileSync(
    join(home, "env"),
    "PLATO_PASSCODE='pass'\nPLATO_COOKIE_SECRET='sec'\nPLATO_TIME_ZONE='UTC'\n"
  )
  symlinkSync("releases/a", join(home, "current"))
  writeFileSync(join(home, "run.sh"), readFileSync(join(MAC, "run.sh")))
}
const start = (extra: Record<string, string> = {}) =>
  spawnSync("bash", [join(home, "run.sh")], {
    env: env(extra),
    encoding: "utf8",
  })
const started = () =>
  readFileSync(join(home, "started"), "utf8").trim().split("\n")
const stage = (name: "next" | "ready", target: string) =>
  symlinkSync(`releases/${target}`, join(home, name))

describe("run.sh", () => {
  it("starts the server from current's folder, on 127.0.0.1, with env", () => {
    installed()
    expect(start().status).toBe(0)
    const real = join(readlinkSync(join(home, "current")))
    expect(started()).toEqual([
      `${join(home, "releases/a")} 127.0.0.1 3999 1 ${join(home, "data/plato.db")} pass`,
    ])
    expect(real).toBe("releases/a")
  })

  it("applies ready: keeps the data as it was, links the new release, once", () => {
    installed()
    mkdirSync(join(home, "releases/b"))
    stage("ready", "b")
    start()
    expect(started()[0]).toContain(join(home, "releases/b "))
    expect(readlinkSync(join(home, "current"))).toBe("releases/b")
    expect(readFileSync(join(home, "previous"), "utf8").trim()).toBe("a")
    expect(existsSync(join(home, "ready"))).toBe(false)
    const before = join(home, "before-upgrade")
    expect(readdirSync(before).sort()).toEqual(["plato.db", "plato.db-wal"])
    expect(readFileSync(join(before, "plato.db-wal"), "utf8")).toBe("wal1")
    // A restart does not repeat it: the copy is not made again.
    writeFileSync(join(home, "data/plato.db"), "db2")
    start()
    expect(readFileSync(join(before, "plato.db"), "utf8")).toBe("db1")
    expect(started()).toHaveLength(2)
  })

  it("replaces an earlier before-upgrade/ and does not nest it", () => {
    installed()
    mkdirSync(join(home, "releases/b"))
    mkdirSync(join(home, "releases/c"))
    stage("ready", "b")
    start()
    writeFileSync(join(home, "data/plato.db"), "db2")
    stage("ready", "c")
    start()
    const before = join(home, "before-upgrade")
    expect(readdirSync(before).sort()).toEqual(["plato.db", "plato.db-wal"])
    expect(readFileSync(join(before, "plato.db"), "utf8")).toBe("db2")
    expect(
      readdirSync(home).filter((f) => f.startsWith("before-upgrade"))
    ).toEqual(["before-upgrade"])
    expect(readFileSync(join(home, "previous"), "utf8").trim()).toBe("b")
  })

  it("starts the old release and says why when the copy fails", () => {
    installed()
    mkdirSync(join(home, "releases/b"))
    stage("ready", "b")
    // `cp` fails, as a full disk would make it.
    writeFileSync(
      join(bin, "cp"),
      "#!/bin/bash\necho 'cp: no space left' >&2\nexit 1\n"
    )
    chmodSync(join(bin, "cp"), 0o755)
    const r = start()
    expect(r.stdout).toMatch(/upgrade failed, starting releases\/a/)
    expect(readlinkSync(join(home, "current"))).toBe("releases/a")
    expect(existsSync(join(home, "ready"))).toBe(false)
    expect(existsSync(join(home, "before-upgrade"))).toBe(false)
    expect(started()[0]).toContain(join(home, "releases/a "))
  })

  it("keeps the last complete before-upgrade/ when the copy fails", () => {
    installed()
    mkdirSync(join(home, "before-upgrade"))
    writeFileSync(join(home, "before-upgrade/plato.db"), "old")
    mkdirSync(join(home, "releases/b"))
    stage("ready", "b")
    writeFileSync(join(bin, "cp"), "#!/bin/bash\nexit 1\n")
    chmodSync(join(bin, "cp"), 0o755)
    start()
    expect(readFileSync(join(home, "before-upgrade/plato.db"), "utf8")).toBe(
      "old"
    )
    expect(existsSync(join(home, "before-upgrade.tmp"))).toBe(false)
  })

  it("puts the old before-upgrade/ back when a stop left it aside", () => {
    installed()
    mkdirSync(join(home, "before-upgrade.old"))
    writeFileSync(join(home, "before-upgrade.old/plato.db"), "old")
    mkdirSync(join(home, "before-upgrade.tmp"))
    start()
    expect(readFileSync(join(home, "before-upgrade/plato.db"), "utf8")).toBe(
      "old"
    )
    expect(
      readdirSync(home).filter((f) => f.endsWith(".old") || f.endsWith(".tmp"))
    ).toEqual([])
  })

  it("skips a ready whose release is missing and says so", () => {
    installed()
    stage("ready", "gone")
    expect(start().stdout).toMatch(/is missing/)
    expect(readlinkSync(join(home, "current"))).toBe("releases/a")
    expect(existsSync(join(home, "ready"))).toBe(false)
  })
})

describe("make_release and upgrade.sh", () => {
  const commit = () => git("rev-parse", "--short=12", "HEAD")

  it("copies the release with the backup scripts, as the image has them", () => {
    installed()
    const r = sh("upgrade.sh")
    expect(r.status).toBe(0)
    const rel = join(home, "releases", commit())
    expect(readdirSync(rel).sort()).toEqual(["lib", "scripts", "server.js"])
    expect(readlinkSync(join(home, "next"))).toBe(`releases/${commit()}`)
  })

  it("gets what voice input needs before the release is staged (v3.1)", () => {
    installed()
    const r = sh("upgrade.sh")
    expect(r.status).toBe(0)
    expect(readFileSync(join(dir, "speech.log"), "utf8")).toBe(
      "fetched; next: none\n"
    )
    expect(r.stderr).not.toContain("mac:speech")
    // The release names its own speech program from these (D4).
    const rel = join(home, "releases", commit())
    expect(existsSync(join(rel, "scripts/speech/fetch.sh"))).toBe(true)
  })

  it("stages the release though that fails, and says what to run (v3.1)", () => {
    installed()
    const r = sh("upgrade.sh", { SPEECH_FAILS: "1" })
    expect(r.status).toBe(0)
    expect(r.stderr).toContain("run 'npm run mac:speech'")
    expect(readlinkSync(join(home, "next"))).toBe(`releases/${commit()}`)
  })

  it("refuses a checkout with uncommitted changes and stages nothing", () => {
    installed()
    writeFileSync(join(repo, "lib/db/files.ts"), "// changed")
    const r = sh("upgrade.sh")
    expect(r.status).not.toBe(0)
    expect(r.stderr).toMatch(/uncommitted changes/)
    expect(existsSync(join(home, "next"))).toBe(false)
    expect(readdirSync(join(home, "releases"))).toEqual(["a"])
  })

  it("uses a release that is already complete, and replaces a half copy", () => {
    installed()
    const rel = join(home, "releases", commit())
    mkdirSync(rel)
    writeFileSync(join(rel, "server.js"), "// kept")
    mkdirSync(`${rel}.tmp`)
    expect(sh("upgrade.sh").status).toBe(0)
    // Not replaced, and not nested.
    expect(readFileSync(join(rel, "server.js"), "utf8")).toBe("// kept")
    expect(existsSync(join(rel, `${commit()}.tmp`))).toBe(false)
    expect(readlinkSync(join(home, "next"))).toBe(`releases/${commit()}`)
  })

  it("starts over from a half copy left by a failed run", () => {
    installed()
    const rel = join(home, "releases", commit())
    mkdirSync(`${rel}.tmp`)
    writeFileSync(join(`${rel}.tmp`, "junk"), "half")
    expect(sh("upgrade.sh").status).toBe(0)
    expect(readdirSync(rel).sort()).toEqual(["lib", "scripts", "server.js"])
    expect(existsSync(`${rel}.tmp`)).toBe(false)
  })

  it("keeps current, next, ready and previous, and removes the rest", () => {
    installed()
    for (const r of ["old", "prev", "rdy"]) mkdirSync(join(home, "releases", r))
    writeFileSync(join(home, "previous"), "prev\n")
    stage("ready", "rdy")
    expect(sh("upgrade.sh").status).toBe(0)
    expect(readdirSync(join(home, "releases")).sort()).toEqual(
      ["a", "prev", "rdy", commit()].sort()
    )
  })

  describe("keeps the releases a before-v2- copy names (D168, #281)", () => {
    const copy = (day: string, name: string) => {
      const d = join(home, "data/backups", `before-v2-${day}-040000`)
      mkdirSync(d, { recursive: true })
      writeFileSync(join(d, "release.txt"), `${name}\n`)
    }
    const names = () => readdirSync(join(home, "releases")).sort()
    function base() {
      installed()
      for (const r of ["v16rel", "prev"]) mkdirSync(join(home, "releases", r))
      writeFileSync(join(home, "previous"), "prev\n")
    }

    it("keeps the release a copy names, though previous is another", () => {
      base()
      copy("20261219", "v16rel")
      expect(sh("upgrade.sh").status).toBe(0)
      expect(names()).toEqual(["a", "prev", "v16rel", commit()].sort())
    })

    it("keeps what two copies name, one each", () => {
      base()
      mkdirSync(join(home, "releases", "second"))
      copy("20261219", "v16rel")
      copy("20261220", "second")
      expect(sh("upgrade.sh").status).toBe(0)
      expect(names()).toEqual(
        ["a", "prev", "second", "v16rel", commit()].sort()
      )
    })

    it("keeps a name and not a release whose name is only a part of it", () => {
      base()
      mkdirSync(join(home, "releases", "v16"))
      copy("20261219", "v16rel")
      expect(sh("upgrade.sh").status).toBe(0)
      expect(names()).toEqual(["a", "prev", "v16rel", commit()].sort())
    })

    it("removes it when no copy names it", () => {
      base()
      expect(sh("upgrade.sh").status).toBe(0)
      expect(names()).toEqual(["a", "prev", commit()].sort())
    })

    it("removes it once the daily clean-up has removed the copy (30 stay, 31 go)", () => {
      base()
      copy("20261219", "v16rel")
      expect(removeOldCopies(join(home, "data/backups"), "2027-01-18")).toEqual(
        []
      )
      expect(sh("upgrade.sh").status).toBe(0)
      expect(names()).toContain("v16rel")
      rmSync(join(home, "releases", commit()), { recursive: true })
      rmSync(join(home, "next"))
      expect(removeOldCopies(join(home, "data/backups"), "2027-01-19")).toEqual(
        ["before-v2-20261219-040000"]
      )
      expect(sh("upgrade.sh").status).toBe(0)
      expect(names()).toEqual(["a", "prev", commit()].sort())
    })

    it("stops with nothing built, linked or removed when it cannot read the copies", () => {
      base()
      copy("20261219", "v16rel")
      const r = sh("upgrade.sh", { KEEP_FAILS: "1" })
      expect(r.status).toBe(1)
      expect(r.stderr).toMatch(/could not read which releases/)
      expect(existsSync(join(home, "next"))).toBe(false)
      expect(names()).toEqual(["a", "prev", "v16rel"])
    })
  })

  it("says so and stages nothing when that commit is already running", () => {
    installed()
    mkdirSync(join(home, "releases", commit()))
    rmSync(join(home, "current"))
    symlinkSync(`releases/${commit()}`, join(home, "current"))
    expect(sh("upgrade.sh").stdout).toMatch(/already running/)
    expect(existsSync(join(home, "next"))).toBe(false)
  })
})

describe("the README's way to check an upgrade to v2 (T011, D139)", () => {
  const md = () => readFileSync(join(process.cwd(), "README.md"), "utf8")
  function block() {
    const m = md().match(
      /<!-- upgrade-check:begin -->\n\s*```sh\n([\s\S]*?)```\n\s*<!-- upgrade-check:end -->/
    )
    expect(
      m,
      "the README's two marker lines and the block between them"
    ).not.toBeNull()
    return m![1]
  }
  /** The Plato folder after v2's first start, with `curl` answering `code`. */
  function after(files: string[], code: string) {
    installed()
    mkdirSync(join(home, "releases/b"))
    rmSync(join(home, "current"))
    symlinkSync("releases/b", join(home, "current"))
    const copy = join(home, "data/backups/before-v2-20261219-040000")
    mkdirSync(copy, { recursive: true })
    for (const f of files) writeFileSync(join(copy, f), "x")
    writeFileSync(join(bin, "curl"), `#!/bin/bash\necho ${code}\n`)
    chmodSync(join(bin, "curl"), 0o755)
    return spawnSync("bash", ["-c", block()], {
      cwd: home,
      env: env(),
      encoding: "utf8",
    })
  }
  const WHOLE = ["plato.db", "built", "course-sources", "builds", "release.txt"]

  it("prints the release, nothing about the copy, and 200 when it worked", () => {
    const r = after(WHOLE, "200")
    expect(r.stdout.trim().split("\n")).toEqual(["releases/b", "200"])
  })
  it("names what the copy lacks, and shows what Plato answered", () => {
    const r = after(["plato.db", "built"], "502")
    expect(r.stdout).toContain("the copy has no release.txt")
    expect(r.stdout).toContain("the copy has no builds")
    expect(r.stdout.trim().split("\n").at(-1)).toBe("502")
  })
  it("has the three things T011 asks for", () => {
    const readme = md()
    expect(readme).toMatch(/\*\*Upgrading from v1\.6 to v2\.\*\*/)
    expect(readme).toMatch(/Whoever runs the upgrade checks afterwards/)
    expect(readme).toMatch(/\*\*Going back to v1\.6 from the copy/)
  })
})

describe("the README's steps for going back", () => {
  /** The fenced block, with `<checkout>` a folder whose service.sh logs. */
  function steps() {
    const md = readFileSync(join(process.cwd(), "README.md"), "utf8")
    const block = md
      .split("**Going back**")[1]
      .match(/```sh\n([\s\S]*?)```/)![1]
    const checkout = join(dir, "checkout")
    mkdirSync(join(checkout, "scripts/mac"), { recursive: true })
    writeFileSync(
      join(checkout, "scripts/mac/service.sh"),
      `#!/bin/bash\necho "$1" >> "${dir}/service.log"\n[ -z "$SERVICE_FAILS" ]\n`
    )
    return block.replace(/<checkout>/g, checkout)
  }
  const run = (extra: Record<string, string> = {}) =>
    spawnSync("bash", ["-c", steps()], {
      cwd: home,
      env: env(extra),
      encoding: "utf8",
    })

  function upgraded() {
    installed()
    mkdirSync(join(home, "releases/b"))
    stage("ready", "b")
    start()
    writeFileSync(join(home, "data/plato.db"), "db2")
    mkdirSync(join(home, "data/backups/plato-2"), { recursive: true })
  }

  it("puts the earlier data and release back, keeping the newer data beside it", () => {
    upgraded()
    expect(run().status).toBe(0)
    expect(readFileSync(join(home, "data/plato.db"), "utf8")).toBe("db1")
    expect(readFileSync(join(home, "data/plato.db-wal"), "utf8")).toBe("wal1")
    expect(readlinkSync(join(home, "current"))).toBe("releases/a")
    // The current credentials and backups moved across.
    expect(readdirSync(join(home, "data")).sort()).toEqual(
      ["backups", "credentials", "plato.db", "plato.db-wal"].sort()
    )
    expect(existsSync(join(home, "data/backups/plato-2"))).toBe(true)
    const after = readdirSync(home).filter((f) =>
      f.startsWith("after-upgrade-")
    )
    expect(after).toHaveLength(1)
    expect(readFileSync(join(home, after[0], "plato.db"), "utf8")).toBe("db2")
    expect(readFileSync(join(dir, "service.log"), "utf8")).toBe("stop\nstart\n")
  })

  it("touches nothing when pasted a second time", () => {
    upgraded()
    expect(run().status).toBe(0)
    const before = readdirSync(home).sort()
    expect(run().status).not.toBe(0)
    expect(readdirSync(home).sort()).toEqual(before)
    expect(readFileSync(join(home, "data/plato.db"), "utf8")).toBe("db1")
    expect(readFileSync(join(dir, "service.log"), "utf8")).toBe("stop\nstart\n")
  })

  it("stops at once when the service will not stop", () => {
    upgraded()
    const before = readdirSync(home).sort()
    expect(run({ SERVICE_FAILS: "1" }).status).not.toBe(0)
    expect(readdirSync(home).sort()).toEqual(before)
    expect(readFileSync(join(home, "data/plato.db"), "utf8")).toBe("db2")
    expect(readFileSync(join(dir, "service.log"), "utf8")).toBe("stop\n")
  })
})

describe("service.sh without launchd", () => {
  const service = (
    args: string[],
    extra: Record<string, string> = {},
    input = ""
  ) =>
    spawnSync("bash", [join(MAC, "service.sh"), ...args], {
      env: env(extra),
      input,
      encoding: "utf8",
    })

  it("writes a plist that keeps the service alive and holds no secret", () => {
    const r = service(["plist"], {
      PLATO_PASSCODE: "a-passcode-in-the-environment",
      PLATO_COOKIE_SECRET: "a-secret-in-the-environment",
    })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/<key>KeepAlive<\/key><true\/>/)
    expect(r.stdout).toMatch(/<key>RunAtLoad<\/key><true\/>/)
    expect(r.stdout).toContain(`<string>${home}/run.sh</string>`)
    expect(r.stdout).not.toMatch(/PASSCODE|COOKIE|SECRET|environment<\/string>/)
  })

  const GOOD = "a-passcode-of-more-than-twenty"

  it("writes env with mode 600 whatever the umask, from standard input, and never prints it", () => {
    const r = spawnSync(
      "bash",
      ["-c", `umask 022; bash "${join(MAC, "service.sh")}" write-env`],
      {
        env: env({ PLATO_TIME_ZONE: "Europe/Berlin" }),
        input: `PLATO_PASSCODE=${GOOD}\n`,
        encoding: "utf8",
      }
    )
    expect(r.status).toBe(0)
    expect(r.stdout + r.stderr).not.toMatch(/a-passcode-of|COOKIE/)
    const file = join(home, "env")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const text = readFileSync(file, "utf8")
    expect(text).toContain(`PLATO_PASSCODE='${GOOD}'`)
    expect(text).toMatch(/PLATO_COOKIE_SECRET='[0-9a-f]{64}'/)
    expect(text).toContain("PLATO_TIME_ZONE='Europe/Berlin'")
  })

  it("never makes a passcode up: none obtained is refused with nothing written (D31)", () => {
    for (const input of [
      "",
      "PLATO_COOKIE_SECRET=only-a-secret\n",
      "PLATO_PASSCODE=\n",
    ]) {
      const r = service(["write-env"], {}, input)
      expect(r.status).toBe(1)
      expect(r.stderr).toMatch(/no passcode/)
    }
    expect(existsSync(home)).toBe(false)
  })

  it("takes the cookie secret from standard input when one is given", () => {
    const secret = "f".repeat(64)
    const r = service(
      ["write-env"],
      {},
      `PLATO_PASSCODE=${GOOD}\nPLATO_COOKIE_SECRET=${secret}\n`
    )
    expect(r.status).toBe(0)
    expect(readFileSync(join(home, "env"), "utf8")).toContain(
      `PLATO_COOKIE_SECRET='${secret}'`
    )
  })

  it("counts characters, not bytes, whatever the locale it is started in", () => {
    // 12 characters, 24 bytes: too short for the server (D31).
    const r = service(
      ["write-env"],
      { LC_ALL: "C", LANG: "C" },
      `PLATO_PASSCODE=${"é".repeat(12)}\n`
    )
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/has 12 characters/)
    expect(existsSync(home)).toBe(false)
  })

  it("refuses a passcode under 20 characters, with nothing written, and never prints it (D31)", () => {
    const short = "x".repeat(MIN_PASSCODE_LENGTH - 1)
    const r = service(["write-env"], {}, `PLATO_PASSCODE=${short}\n`)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/at least 20/)
    expect(r.stdout + r.stderr).not.toContain(short)
    expect(existsSync(home)).toBe(false)
    const just = "y".repeat(MIN_PASSCODE_LENGTH)
    expect(service(["write-env"], {}, `PLATO_PASSCODE=${just}\n`).status).toBe(
      0
    )
  })

  it("compares with the length the server needs", () => {
    const script = readFileSync(join(MAC, "service.sh"), "utf8")
    expect(script).toContain(`MIN_PASSCODE_LENGTH=${MIN_PASSCODE_LENGTH}\n`)
  })

  it("install gets what voice input needs, and goes on when it cannot (v3.1)", () => {
    writeFileSync(
      join(bin, "launchctl"),
      `#!/bin/bash\necho "$1" >> "${dir}/launchctl.log"\n[ "$1" != print ]\n`
    )
    chmodSync(join(bin, "launchctl"), 0o755)
    const r = service(
      ["install"],
      { SPEECH_FAILS: "1", PLATO_TIME_ZONE: "UTC" },
      `PLATO_PASSCODE=${GOOD}\n`
    )
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(join(dir, "speech.log"))).toBe(true)
    expect(r.stderr).toContain("run 'npm run mac:speech'")
    expect(readlinkSync(join(home, "current"))).toMatch(/^releases\//)
    expect(readFileSync(join(dir, "launchctl.log"), "utf8")).toContain(
      "bootstrap"
    )
  })

  it("install refuses before it builds, downloads or writes anything (D31)", () => {
    const r = service(["install"], {}, "PLATO_PASSCODE=short\n")
    expect(r.status).toBe(1)
    expect(existsSync(home)).toBe(false)
    expect(existsSync(join(dir, "service.log"))).toBe(false)
    expect(existsSync(join(dir, "speech.log"))).toBe(false)
  })

  it("keeps an apostrophe in the passcode, as the launcher reads env as shell (D31)", () => {
    const sentence = "don't forget the passcode, it's long"
    installed()
    rmSync(join(home, "env"))
    expect(
      service(["write-env"], {}, `PLATO_PASSCODE=${sentence}\n`).status
    ).toBe(0)
    expect(readFileSync(join(home, "env"), "utf8")).toContain(
      "PLATO_PASSCODE='don'\\''t forget the passcode, it'\\''s long'"
    )
    // The launcher starts the server with the same text.
    expect(start().status).toBe(0)
    expect(started()[0]).toContain(sentence)
  })

  describe("in a terminal (D31)", () => {
    // A real terminal for the script's standard input, as Python's pty gives
    // it: the answers are typed after each question, as a person would.
    const PTY = `
import os, pty, sys, json, select, time, termios
answers = json.loads(sys.argv[1]); args = sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash"] + args)
out = b""
def until(marker):
    global out
    while marker not in out:
        r, _, _ = select.select([fd], [], [], 15)
        if not r: break
        try: chunk = os.read(fd, 4096)
        except OSError: break
        if not chunk: break
        out += chunk
for marker in [b"Passcode: ", b"Again: "]:
    if not answers: break
    until(marker)
    # Type only once the script has switched the terminal's echo off, as a
    # person who sees the prompt would; a slow machine is waited for.
    for _ in range(300):
        if not termios.tcgetattr(fd)[3] & termios.ECHO: break
        time.sleep(0.05)
    os.write(fd, answers.pop(0).encode() + b"\\n")
while True:
    r, _, _ = select.select([fd], [], [], 15)
    if not r:  # still waiting for an answer nobody gives
        os.kill(pid, 9)
        out += b"[no more output in 15 s]"
        break
    try: chunk = os.read(fd, 4096)
    except OSError: break
    if not chunk: break
    out += chunk
_, status = os.waitpid(pid, 0)
print(json.dumps({"out": out.decode(errors="replace"), "status": os.waitstatus_to_exitcode(status)}))
`
    const typed = (answers: string[], args = ["write-env"]) => {
      const r = spawnSync(
        "python3",
        ["-c", PTY, JSON.stringify(answers), join(MAC, "service.sh"), ...args],
        { env: env({ PLATO_TIME_ZONE: "UTC" }), encoding: "utf8" }
      )
      expect(r.status).toBe(0)
      return JSON.parse(r.stdout) as { out: string; status: number }
    }

    it("asks twice, shows nothing while it is typed, and keeps it only in env", () => {
      const r = typed([GOOD, GOOD])
      expect(r.status).toBe(0)
      expect(r.out).toContain("Passcode: ")
      expect(r.out).toContain("Again: ")
      expect(r.out).not.toContain(GOOD)
      expect(readFileSync(join(home, "env"), "utf8")).toContain(
        `PLATO_PASSCODE='${GOOD}'`
      )
    })

    it("refuses two that differ, with nothing written", () => {
      const r = typed([GOOD, GOOD + "x"])
      expect(r.status).toBe(1)
      expect(r.out).toMatch(/not the same/)
      expect(existsSync(home)).toBe(false)
    })

    it("refuses one under 20 characters, with nothing written", () => {
      const r = typed(["short-one", "short-one"])
      expect(r.status).toBe(1)
      expect(r.out).toMatch(/at least 20/)
      expect(r.out).not.toContain("short-one")
      expect(existsSync(home)).toBe(false)
    })

    it("asks nothing when there is an env", () => {
      mkdirSync(home, { recursive: true })
      writeFileSync(join(home, "env"), "PLATO_PASSCODE='mine'\n")
      const r = typed([], ["write-env"])
      expect(r.out).not.toContain("Passcode: ")
      expect(readFileSync(join(home, "env"), "utf8")).toBe(
        "PLATO_PASSCODE='mine'\n"
      )
    })
  })

  it("leaves an env that is there as it is", () => {
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, "env"), "PLATO_PASSCODE='mine'\n", { mode: 0o640 })
    expect(
      service(["write-env"], {}, "PLATO_PASSCODE=other-passcode-long-enough\n")
        .status
    ).toBe(0)
    expect(readFileSync(join(home, "env"), "utf8")).toBe(
      "PLATO_PASSCODE='mine'\n"
    )
    expect(statSync(join(home, "env")).mode & 0o777).toBe(0o640)
  })
})

describe("upgrade.sh, more", () => {
  it("refuses a checkout with an untracked file", () => {
    installed()
    writeFileSync(join(repo, "scratch.txt"), "x")
    const r = sh("upgrade.sh")
    expect(r.status).not.toBe(0)
    expect(r.stderr).toMatch(/uncommitted changes/)
    expect(existsSync(join(home, "next"))).toBe(false)
  })

  it("withdraws a staged upgrade when run on the release that is running", () => {
    installed()
    expect(sh("upgrade.sh").status).toBe(0)
    const commit = git("rev-parse", "--short=12", "HEAD")
    rmSync(join(home, "current"))
    symlinkSync(`releases/${commit}`, join(home, "current"))
    expect(existsSync(join(home, "next"))).toBe(true)
    expect(sh("upgrade.sh").stdout).toMatch(/already running.*withdrawn/)
    expect(existsSync(join(home, "next"))).toBe(false)
  })
})

describe("run.sh, hidden files", () => {
  it("keeps dotfiles of data/ in before-upgrade/", () => {
    installed()
    writeFileSync(join(home, "data/.hidden"), "h")
    mkdirSync(join(home, "releases/b"))
    stage("ready", "b")
    start()
    expect(readFileSync(join(home, "before-upgrade/.hidden"), "utf8")).toBe("h")
  })
})
