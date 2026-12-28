import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { openDb } from "../db/client"
import { migrate } from "../db/migrate"
import { upgradeCourses } from "./courses"

// The README's steps for going back to v1.6 from the copy the upgrade made
// (v2 T010, D49), run as written in a temporary Plato folder. The service is
// a fake service.sh that records what it was asked and what the folder looked
// like then, so the order is asserted and launchctl is never reached.

const FIXTURE = join(process.cwd(), "test/fixtures/v1.6")
let dir: string
let home: string
let log: string

const steps = (
  readme = readFileSync(join(process.cwd(), "README.md"), "utf8")
) => {
  const m = readme.match(
    /<!-- going-back-v2:begin -->\n\s*```sh\n([\s\S]*?)```\n\s*<!-- going-back-v2:end -->/
  )
  expect(
    m,
    "the README's two marker lines and the block between them"
  ).not.toBeNull()
  return m![1].replace(/<checkout>/g, join(dir, "checkout"))
}
const run = (extra: Record<string, string> = {}) =>
  spawnSync("bash", ["-c", steps()], {
    cwd: home,
    env: {
      PATH: process.env.PATH!,
      HOME: dir,
      NODE_ENV: "test" as const,
      ...extra,
    },
    encoding: "utf8",
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-t010-back-"))
  home = join(dir, "Plato")
  log = join(dir, "service.log")
  mkdirSync(join(dir, "checkout/scripts/mac"), { recursive: true })
  // Records the call, and whether data/ and `current` are the old or new ones then.
  writeFileSync(
    join(dir, "checkout/scripts/mac/service.sh"),
    `#!/bin/bash
echo "$1 data=$([ -d data/built ] && echo v16 || echo v2) current=$(readlink current)" >> "${log}"
[ -z "$SERVICE_FAILS" ]
`
  )
  // The data as v2's first start left it: courses gone, a copy beside.
  mkdirSync(join(home, "data"), { recursive: true })
  for (const f of ["plato.db", "built", "course-sources", "builds"])
    spawnSync("cp", ["-R", join(FIXTURE, f), join(home, "data", f)])
  mkdirSync(join(home, "data/credentials"))
  writeFileSync(join(home, "data/credentials/token"), "t")
  mkdirSync(join(home, "releases/v16rel/lib/db/migrations/meta"), {
    recursive: true,
  })
  writeFileSync(
    join(home, "releases/v16rel/lib/db/migrations/meta/_journal.json"),
    JSON.stringify({ entries: [{ tag: "0011_v1_5_retire_operator" }] })
  )
  mkdirSync(join(home, "releases/v2rel"))
  symlinkSync("releases/v2rel", join(home, "current"))
  upgradeCourses({
    dataDir: join(home, "data"),
    previous: "v16rel",
    now: () => Date.UTC(2026, 11, 20, 10, 0, 0),
    migrate: (p) => {
      const db = openDb(p)
      try {
        migrate(db)
      } finally {
        db.$client.close()
      }
    },
  })
  // A learner's new work since, and a newer daily backup.
  const db = new Database(join(home, "data/plato.db"))
  db.exec(
    "INSERT INTO subject (id, name, created_at, last_worked_at) VALUES ('s1', 'new', 1, 1)"
  )
  db.close()
  mkdirSync(join(home, "data/backups/plato-2026-12-21T00-00-00-000Z"), {
    recursive: true,
  })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("the README's steps for going back to v1.6 from the upgrade's copy", () => {
  it("puts v1.6's data and release back, with the service stopped before and started after", () => {
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    // Order: stop saw v2's data and release; start saw v1.6's.
    expect(readFileSync(log, "utf8")).toBe(
      "stop data=v2 current=releases/v2rel\nstart data=v16 current=releases/v16rel\n"
    )
    expect(readlinkSync(join(home, "current"))).toBe("releases/v16rel")
    // Opens with v1.6's own tables, all four kinds of course there.
    const db = new Database(join(home, "data/plato.db"), { readonly: true })
    expect(
      db.prepare("SELECT count(*) FROM course_request").pluck().get()
    ).toBe(3)
    expect(
      db.prepare("SELECT state FROM build ORDER BY id").pluck().all()
    ).toEqual(["done", "paused", "paused"])
    expect(
      db.prepare("SELECT count(*) FROM __drizzle_migrations").pluck().get()
    ).toBe(12)
    db.close()
    for (const f of ["built", "course-sources", "builds"])
      expect(existsSync(join(home, "data", f)), f).toBe(true)
    // Credentials and the newer backups moved across; the newer data is kept beside.
    expect(existsSync(join(home, "data/credentials/token"))).toBe(true)
    expect(
      existsSync(join(home, "data/backups/plato-2026-12-21T00-00-00-000Z"))
    ).toBe(true)
    const after = readdirSync(home).filter((f) =>
      f.startsWith("after-upgrade-")
    )
    expect(after).toHaveLength(1)
    const kept = new Database(join(home, after[0], "plato.db"), {
      readonly: true,
    })
    // The one written after the upgrade, and Reviews.
    expect(kept.prepare("SELECT count(*) FROM subject").pluck().get()).toBe(2)
    kept.close()
  })
  it("touches nothing when the copy names no release (a copy from a restored backup)", () => {
    const c = join(
      home,
      "data/backups",
      readdirSync(join(home, "data/backups")).find((n) =>
        n.startsWith("before-v2-")
      )!
    )
    rmSync(join(c, "release.txt"))
    const before = readdirSync(home).sort()
    expect(run().status).not.toBe(0)
    expect(readdirSync(home).sort()).toEqual(before)
    expect(existsSync(log)).toBe(false)
    expect(readlinkSync(join(home, "current"))).toBe("releases/v2rel")
  })
  it("touches nothing when the release folder is gone, or there is no copy", () => {
    rmSync(join(home, "releases/v16rel"), { recursive: true })
    const before = readdirSync(home).sort()
    expect(run().status).not.toBe(0)
    expect(readdirSync(home).sort()).toEqual(before)
    rmSync(join(home, "data/backups"), { recursive: true })
    expect(run().status).not.toBe(0)
    expect(existsSync(log)).toBe(false)
  })
  it("stops at once when the service will not stop", () => {
    const before = readdirSync(home).sort()
    expect(run({ SERVICE_FAILS: "1" }).status).not.toBe(0)
    expect(readdirSync(home).sort()).toEqual(before)
    expect(readlinkSync(join(home, "current"))).toBe("releases/v2rel")
    expect(readFileSync(log, "utf8").split("\n").filter(Boolean)).toHaveLength(
      1
    )
  })
  it("touches nothing, and does not stop the service, when pasted again in the same second", () => {
    // A fixed clock: the second run names the folder the first run made.
    mkdirSync(join(dir, "bin"))
    writeFileSync(
      join(dir, "bin/date"),
      "#!/bin/bash\necho 20261221-000000\n",
      { mode: 0o755 }
    )
    const fixed = { PATH: `${join(dir, "bin")}:${process.env.PATH}` }
    expect(run(fixed).status).toBe(0)
    const names = readdirSync(home).sort()
    const lines = readFileSync(log, "utf8")
    expect(run(fixed).status).not.toBe(0)
    expect(readdirSync(home).sort()).toEqual(names)
    expect(readFileSync(log, "utf8")).toBe(lines)
    const db = new Database(join(home, "data/plato.db"), { readonly: true })
    expect(
      db.prepare("SELECT count(*) FROM course_request").pluck().get()
    ).toBe(3)
    db.close()
  })
})
