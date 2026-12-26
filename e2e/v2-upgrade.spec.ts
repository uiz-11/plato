import { spawn, type ChildProcess } from "node:child_process"
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { expect, test } from "@playwright/test"

import {
  COURSE_FOLDERS,
  COURSE_TABLES,
  V16_LAST_TAG,
} from "../lib/upgrade/courses"
import { serveFake } from "../lib/chatgpt/fake"
import { teacherWorld, TEACHER } from "../test/teacher"
import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// v2 T011, D138: the upgrade from v1.6 and a staged upgrade, through the
// installed service's own launcher (scripts/mac/run.sh) on a test label, port
// and home, restarted as launchd restarts it. launchctl itself is never
// reached: the real label would load a job in the learner's session.

test.setTimeout(180_000)
test.skip(({ isMobile }) => isMobile, "no phone view")

const ROOT = join(import.meta.dirname, "..")
const PORT = Number(process.env.E2E_PORT ?? 3100) + 13
const BASE = `http://127.0.0.1:${PORT}`
const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }
const FIXTURE = join(ROOT, "test/fixtures/v1.6")
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let home = ""
let launcher: Launcher | null = null
let closeFake: (() => Promise<void>) | null = null
let fakeUrl = ""
let fakeOf: Awaited<ReturnType<typeof serveFake>>["fake"] | null = null

/** What launchd does with the launcher: start it again whenever it ends. */
class Launcher {
  starts = 0
  codes: (number | null)[] = []
  private child: ChildProcess | null = null
  private stopped = false
  output = ""

  constructor(private readonly extra: Record<string, string>) {
    this.spawn()
  }

  private spawn() {
    this.starts++
    const child = spawn("bash", [join(home, "run.sh")], {
      env: {
        NODE_ENV: "test" as const,
        PATH: process.env.PATH,
        HOME: home,
        PLATO_MAC_HOME: home,
        PLATO_MAC_PORT: String(PORT),
        PLATO_MAC_LABEL: "local.plato.t011test",
        PLATO_NODE: process.execPath,
        ...this.extra,
      },
      stdio: ["ignore", "pipe", "pipe"],
    })
    this.child = child
    child.stdout!.on("data", (d) => (this.output += d))
    child.stderr!.on("data", (d) => (this.output += d))
    child.on("exit", (code) => {
      this.codes.push(code)
      if (!this.stopped) setTimeout(() => !this.stopped && this.spawn(), 300)
    })
  }

  /** The stop that follows an `extra` change: the next start has the new env. */
  setEnv(extra: Record<string, string>) {
    for (const k of Object.keys(this.extra)) delete this.extra[k]
    Object.assign(this.extra, extra)
  }

  async stop() {
    this.stopped = true
    const child = this.child
    if (child && child.exitCode === null && child.signalCode === null) {
      const gone = new Promise((r) => child.once("exit", r))
      child.kill("SIGKILL")
      await gone
    }
  }
}

/** The folder `install` leaves, with release `a` (v2) running and `data` as given. */
function folder(withData: "v1.6" | "none", extra: string[] = []) {
  home = realpathSync(mkdtempSync(join(tmpdir(), "plato-t011-up-")))
  mkdirSync(join(home, "data"), { recursive: true })
  if (withData === "v1.6")
    for (const f of ["plato.db", ...COURSE_FOLDERS])
      cpSync(join(FIXTURE, f), join(home, "data", f), { recursive: true })
  writeFileSync(
    join(home, "env"),
    [
      `PLATO_PASSCODE='${E2E_PASSCODE}'`,
      `PLATO_COOKIE_SECRET='${E2E_COOKIE_SECRET}'`,
      "PLATO_TIME_ZONE='UTC'",
      "PLATO_TEST_HOOKS='1'",
      "PLATO_WORKER_TICK_MS='1000'",
      "PLATO_NO_PREPARE='1'",
      `PLATO_CHATGPT_FAKE_URL='${fakeUrl}'`,
      `PLATO_CREDENTIALS_DIR='${join(home, "data/credentials")}'`,
      ...extra,
      "",
    ].join("\n")
  )
  cpSync(join(ROOT, "scripts/mac/run.sh"), join(home, "run.sh"))
}

/** A release: this checkout's built server, in `releases/<name>`. */
function release(name: string) {
  cpSync(join(ROOT, ".next/standalone"), join(home, "releases", name), {
    recursive: true,
  })
}
const link = (name: string, target: string) =>
  symlinkSync(`releases/${target}`, join(home, name))
const here = (name: string) => {
  try {
    lstatSync(join(home, name))
    return true
  } catch {
    return false
  }
}

/** The status of an address, asked with the passcode; 0 when nothing answers. */
async function status(path: string): Promise<number> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: AUTH,
      redirect: "manual",
      signal: AbortSignal.timeout(3_000),
    })
    await res.arrayBuffer()
    return res.status
  } catch {
    return 0
  }
}
async function untilUp(timeout = 60_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const up = await fetch(`${BASE}/unlock`, {
      signal: AbortSignal.timeout(3_000),
    }).then(
      (r) => r.status === 200,
      () => false
    )
    if (up) return
    await sleep(150)
  }
  throw new Error(`the service did not come up:\n${launcher?.output}`)
}

/** From each start on, what Today, Settings and a course's address answer. */
async function pagesAnswer(times = 6) {
  for (let i = 0; i < times; i++) {
    expect(await status("/")).toBe(200)
    expect(await status("/settings")).toBe(200)
    expect(await status("/library")).toBe(404)
    expect(await status("/courses/how-encryption-works")).toBe(404)
    await sleep(200)
  }
}

function tables(): string[] {
  const db = new Database(join(home, "data/plato.db"), { readonly: true })
  try {
    return db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .pluck()
      .all() as string[]
  } finally {
    db.close()
  }
}
const copies = () => {
  const dir = join(home, "data/backups")
  return existsSync(dir)
    ? readdirSync(dir).filter((n) => n.startsWith("before-v2-"))
    : []
}

test.beforeEach(async () => {
  const fake = await serveFake()
  closeFake = fake.close
  fakeUrl = fake.url
  fakeOf = fake.fake
})
test.afterEach(async () => {
  await launcher?.stop()
  launcher = null
  await closeFake?.()
  if (home) rmSync(home, { recursive: true, force: true })
  home = ""
})

const POINTS = [
  "start",
  "tmp cleared",
  "db copied",
  "folder copied:1",
  "folder copied:2",
  "folder copied:3",
  "copy checked",
  "compare copy made",
  "copy renamed",
  "migrated",
  "table dropped",
  "tables committed",
  "folder removed",
  "end",
]

function v16Home() {
  folder("v1.6")
  // v1.6's release is never run here; its journal is what names it v1.6's.
  mkdirSync(join(home, "releases/v16/lib/db/migrations/meta"), {
    recursive: true,
  })
  writeFileSync(
    join(home, "releases/v16/lib/db/migrations/meta/_journal.json"),
    JSON.stringify({ entries: [{ tag: V16_LAST_TAG }] })
  )
  symlinkSync("releases/v16", join(home, "current"))
  release("v2")
  // The old Plato exited with its folder handed over: `ready` is `next` renamed.
  link("ready", "v2")
}

function finished() {
  expect(readlinkSync(join(home, "current"))).toBe("releases/v2")
  for (const t of COURSE_TABLES) expect(tables()).not.toContain(t)
  expect(tables()).toContain("subject")
  for (const f of COURSE_FOLDERS)
    expect(existsSync(join(home, "data", f)), f).toBe(false)
  const [copy] = copies()
  expect(copies()).toHaveLength(1)
  for (const f of ["plato.db", ...COURSE_FOLDERS, "release.txt"])
    expect(existsSync(join(home, "data/backups", copy, f)), f).toBe(true)
  expect(
    readFileSync(join(home, "data/backups", copy, "release.txt"), "utf8").trim()
  ).toBe("v16")
}

test("the upgrade from v1.6: the pages answer from the first start, the courses go and a copy is kept (SC-009)", async () => {
  v16Home()
  launcher = new Launcher({})
  await untilUp()
  await pagesAnswer()
  finished()
  // The learner's own settings came through the migrations.
  const db = new Database(join(home, "data/plato.db"), { readonly: true })
  expect(db.prepare("SELECT count(*) FROM settings").pluck().get()).toBe(1)
  db.close()
  expect(launcher.starts).toBe(1)
})

for (const point of POINTS) {
  test(`the upgrade killed at "${point}" is finished by the next start (SC-009)`, async () => {
    v16Home()
    launcher = new Launcher({ PLATO_UPGRADE_STOP: point })
    // Killed at the point; the launcher starts it again with the point off.
    const end = Date.now() + 30_000
    while (launcher.starts < 2 && Date.now() < end) await sleep(100)
    expect(launcher.starts).toBeGreaterThanOrEqual(2)
    if (point === "table dropped")
      // The drop was one transaction that never committed: the courses are
      // still in the database, and the copy beside them is whole.
      for (const t of COURSE_TABLES) expect(tables()).toContain(t)
    launcher.setEnv({})
    await untilUp()
    await pagesAnswer(3)
    finished()
  })
}

/** Release `a` running with its own database; `b` is the next one. */
async function runningWithNext(env: string[] = []) {
  folder("none", env)
  release("a")
  release("b")
  symlinkSync("releases/a", join(home, "current"))
  launcher = new Launcher({})
  await untilUp()
  const set = (sql: string, ...args: unknown[]) => {
    const db = new Database(join(home, "data/plato.db"))
    db.pragma("busy_timeout = 5000")
    db.prepare(sql).run(...args)
    db.close()
  }
  return { set }
}
/** A new subject's chat, made as the page makes one. */
async function newChat(): Promise<string> {
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { ...AUTH, "content-type": "application/json" },
    body: JSON.stringify({ id: "upgrade-subject-1" }),
  })
  expect(res.status).toBe(200)
  return ((await res.json()) as { lessonId: string }).lessonId
}
const applied = () => readlinkSync(join(home, "current")) === "releases/b"
async function untilApplied(within: number) {
  const end = Date.now() + within
  while (!applied() && Date.now() < end) await sleep(500)
  expect(applied()).toBe(true)
}

test("a staged upgrade is held by a learner there 4:50 ago, and applied once it is 5 minutes (FR-014)", async () => {
  const { set } = await runningWithNext()
  const chat = await newChat()
  const signed = Date.now() - (5 * 60_000 - 10_000)
  set("UPDATE lesson SET last_here_at = ? WHERE id = ?", signed, chat)
  link("next", "b")
  await sleep(5_000)
  expect(here("next")).toBe(true)
  expect(applied()).toBe(false)
  await untilApplied(60_000)
  expect(Date.now() - signed).toBeGreaterThanOrEqual(5 * 60_000)
  await untilUp()
  await pagesAnswer(2)
})

test("a staged upgrade is held while the teacher writes, and applied when the answer ends", async () => {
  const world = await teacherWorld()
  try {
    world.script([
      {
        steps: [
          { wait: 15_000 },
          { tool: "write_page", args: { type: "text", text: "Done." } },
        ],
      },
    ])
    const { set } = await runningWithNext([
      `HOME='${world.home}'`,
      `PLATO_CLAUDE='${world.program}'`,
      `PLATO_TEACHER='${TEACHER}'`,
    ])
    const chat = await newChat()
    const said = await fetch(`${BASE}/api/chat/${chat}/say`, {
      method: "POST",
      headers: { ...AUTH, "content-type": "application/json" },
      body: JSON.stringify({ id: "upgrade-message-1", text: "hello" }),
    })
    expect(said.status).toBe(200)
    const began = Date.now()
    await expect.poll(() => world.starts().length).toBe(1)
    // No page has said the learner is there: only the answer holds it.
    set("UPDATE lesson SET last_here_at = NULL")
    link("next", "b")
    await sleep(4_000)
    expect(here("next")).toBe(true)
    expect(applied()).toBe(false)
    await untilApplied(90_000)
    expect(Date.now() - began).toBeGreaterThanOrEqual(15_000)
  } finally {
    await launcher?.stop()
    await world.close()
  }
})
