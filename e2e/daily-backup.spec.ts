import {
  execFileSync,
  spawn,
  spawnSync,
  type ChildProcess,
} from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"
import { ENC, Seed } from "./seed"

// The service's daily backup on the built server, with the real child process
// (v1.6 T003, FR-008, SC-003). The clock is moved through the test route, the
// check runs every 500 ms (D24), and the backup is held or failed with files
// beside the database (D29).

const ROOT = join(import.meta.dirname, "..")
const BASE_PORT = Number(process.env.E2E_PORT ?? 3100)
const PORT = BASE_PORT + 5
const FAKE = `http://127.0.0.1:${BASE_PORT + 2}`
const BASE = `http://127.0.0.1:${PORT}`
const DAY = 24 * 60 * 60 * 1000
const stamp = (at: number) =>
  `plato-${new Date(at).toISOString().replace(/[:.]/g, "-")}`

test.skip(({ isMobile }) => isMobile, "no phone view")
test.setTimeout(240_000)

let folder: string
let data: string
let child: ChildProcess | null = null
let exited: Promise<number | null>
let out = ""

test.beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "plato-bk-"))
  data = join(folder, "data")
  mkdirSync(data)
  mkdirSync(join(folder, "releases/x"), { recursive: true })
  out = ""
})
test.afterEach(() => {
  child?.kill("SIGKILL")
  child = null
  killBackupChild()
  rmSync(folder, { recursive: true, force: true })
})

interface Opts {
  service?: boolean
  zone?: string
  builder?: boolean
}
async function start({
  service = true,
  zone = "UTC",
  builder = false,
}: Opts = {}) {
  child = spawn("node", [".next/standalone/server.js"], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      PORT: String(PORT),
      HOSTNAME: "127.0.0.1",
      ...(service ? { PLATO_SERVICE: "1" } : {}),
      PLATO_DB_PATH: join(data, "plato.db"),
      PLATO_CONTENT_DIR: join(ROOT, "e2e/fixtures/content"),
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TIME_ZONE: zone,
      PLATO_TEST_HOOKS: "1",
      PLATO_BACKUP_CHECK_MS: "500",
      PLATO_CHATGPT_FAKE_URL: FAKE,
      PLATO_CREDENTIALS_DIR: join(data, "credentials"),
      ...(builder ? { PLATO_BUILDER_FIXTURE: "leap-years" } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout!.on("data", (d) => (out += d))
  child.stderr!.on("data", (d) => (out += d))
  exited = new Promise((r) => child!.on("exit", (code) => r(code)))
  for (let i = 0; i < 150; i++) {
    const up = await fetch(`${BASE}/unlock`).then(
      () => true,
      () => false
    )
    if (up) return
    await sleep(300)
  }
  throw new Error(`the server did not start:\n${out}`)
}
/** Kills this test's backup child only: its argument is under this test's folder. */
const killBackupChild = () =>
  spawnSync("pkill", ["-9", "-f", `db-backup.ts ${data}/backups/`])
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms: number, what: string) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (f()) return
    await sleep(200)
  }
  throw new Error(`timeout: ${what}\n${out.slice(-600)}`)
}

const backups = () => join(data, "backups")
const list = () => (existsSync(backups()) ? readdirSync(backups()).sort() : [])
/** Complete backups: `plato-…` without `.tmp`, with their database. */
const done = () =>
  list().filter(
    (n) =>
      n.startsWith("plato-") &&
      !n.endsWith(".tmp") &&
      existsSync(join(backups(), n, "plato.db"))
  )
const tmps = () => list().filter((n) => n.endsWith(".tmp"))

/** Moves the server's clock to `at`, through the test route. */
async function clock(request: Page["request"], at: number) {
  const res = await request.post(`${BASE}/api/test/clock`, {
    data: { days: (at - Date.now()) / DAY },
  })
  expect(res.ok()).toBe(true)
}
const gate = (request: Page["request"], body: object) =>
  request.post(`${BASE}/api/test/builder-gate`, { data: body })

async function connect(page: Page) {
  await fetch(`${FAKE}/__test`, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
  new Seed(join(data, "plato.db")).chatgpt({ offerSeen: true }).close()
  await page.goto(`${BASE}/settings`)
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await page
    .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
    .getByRole("button", { name: "Got it" })
    .click()
}

test("a backup on each of 3 learning days, not 2 or 4, while a build runs, and it finishes (SC-003); 31 days old goes, 30 stays", async ({
  page,
  request,
}) => {
  const t0 = Date.now()
  mkdirSync(join(backups(), stamp(t0 - 30 * DAY)), { recursive: true })
  writeFileSync(join(backups(), stamp(t0 - 30 * DAY), "plato.db"), "x")
  mkdirSync(join(backups(), stamp(t0 - 31 * DAY)), { recursive: true })
  mkdirSync(join(backups(), "mine"), { recursive: true })
  await start({ builder: true })
  await connect(page)
  await gate(request, { hold: "find sources" })
  await page.goto(`${BASE}/new`)
  await page
    .getByLabel("What do you want to learn, and why?")
    .fill("Course about tides.")
  await page.getByRole("button", { name: "Build course" }).click()
  await expect(page).toHaveURL(`${BASE}/`)
  const seed = new Seed(join(data, "plato.db"))
  expect(seed.builds().map((b) => b.state)).toContain("building")

  const mine = () => done().filter((n) => n >= stamp(t0 - 1000))
  await until(() => mine().length === 1, 60_000, "day 1")
  // 30 days old stays on the first day; 31 goes.
  expect(list()).toContain(stamp(t0 - 30 * DAY))
  // The server removes it after the child has exited, not at the rename.
  await until(
    () => !list().includes(stamp(t0 - 31 * DAY)),
    30_000,
    "the 31-day-old backup to go"
  )
  expect(list()).toContain(stamp(t0 - 30 * DAY))
  expect(list()).toContain("mine")
  await clock(request, t0 + DAY)
  await until(() => mine().length === 2, 60_000, "day 2")
  await clock(request, t0 + 2 * DAY)
  await until(() => mine().length === 3, 60_000, "day 3")
  // Nothing more on the same days, however many looks.
  await sleep(4000)
  expect(mine()).toHaveLength(3)
  expect(tmps()).toEqual([])
  // The build is still running: backups did not stop it.
  expect(seed.builds().map((b) => b.state)).toContain("building")
  await gate(request, { hold: null, release: true })
  await until(
    () => seed.builds().every((b) => b.state === "done"),
    120_000,
    "build done"
  )
  seed.close()
})

test("the day turns at 04:00 in the learner's time zone", async ({
  request,
}) => {
  await start({ zone: "Europe/Berlin" })
  // Winter: Berlin is UTC+1, so 03:50 local is 02:50 UTC.
  const day = Date.UTC(2027, 0, 20)
  // The server also made one for the real today when it started: wait for
  // the one made at 03:50 itself, by its name, and compare names, not counts.
  const at = (h: number, m: number) =>
    `plato-2027-01-20T${String(h).padStart(2, "0")}-${String(m).padStart(2, "0")}-`
  await clock(request, day + (2 * 60 + 50) * 60_000)
  await until(
    () =>
      done().some((n) => n.startsWith(at(2, 50)) || n.startsWith(at(2, 51))),
    60_000,
    "the backup of 03:50"
  )
  await clock(request, day + (2 * 60 + 59) * 60_000) // 03:59 local
  await sleep(3000)
  const names = done()
  await clock(request, day + (2 * 60 + 59.5) * 60_000)
  await sleep(2000)
  expect(done()).toEqual(names)
  expect(names.some((n) => n.startsWith(at(2, 59)))).toBe(false)
  await clock(request, day + (3 * 60 + 11) * 60_000) // 04:11 local
  await until(
    () => done().some((n) => n.startsWith(at(3, 11))),
    60_000,
    "the next day's backup"
  )
})

test("a backup made to fail leaves the earlier ones, is not tried again that day, and is made the next day", async ({
  request,
}) => {
  const t0 = Date.now()
  mkdirSync(join(backups(), stamp(t0 - 31 * DAY)), { recursive: true })
  writeFileSync(join(backups(), stamp(t0 - 31 * DAY), "plato.db"), "x")
  mkdirSync(join(backups(), stamp(t0 - 5 * DAY)), { recursive: true })
  writeFileSync(join(backups(), stamp(t0 - 5 * DAY), "plato.db"), "x")
  writeFileSync(join(data, "backup-fail"), "")
  await start()
  await until(
    () => out.includes("The daily backup failed"),
    60_000,
    "a failure"
  )
  const failures = () => out.split("The daily backup failed").length - 1
  expect(failures()).toBe(1)
  await sleep(4000) // eight more looks
  expect(failures()).toBe(1)
  expect(done()).toEqual([stamp(t0 - 31 * DAY), stamp(t0 - 5 * DAY)].sort())
  expect(tmps()).toEqual([])
  rmSync(join(data, "backup-fail"))
  await clock(request, t0 + DAY)
  await until(
    () => done().some((n) => n > stamp(t0 - 1000)),
    60_000,
    "next day"
  )
  // The first success removed the 31-day-old one.
  await until(
    () => !done().includes(stamp(t0 - 31 * DAY)),
    30_000,
    "the 31-day-old backup to go"
  )
})

test("killed midway, a backup leaves nothing that counts, and the next start makes that day's; a restart on a day with a backup makes none", async ({
  request,
}) => {
  writeFileSync(join(data, "backup-hold"), "")
  await start()
  await until(() => tmps().length === 1, 60_000, "a backup under way")
  // The database is written and the courses are not: a half backup.
  expect(existsSync(join(backups(), tmps()[0], "plato.db"))).toBe(true)
  expect(existsSync(join(backups(), tmps()[0], "built"))).toBe(false)
  child!.kill("SIGKILL")
  killBackupChild()
  await exited
  expect(done()).toEqual([])
  expect(list().filter((n) => !n.endsWith(".tmp"))).toEqual([])
  rmSync(join(data, "backup-hold"))
  await start()
  await until(() => done().length === 1, 60_000, "that day's backup")
  child!.kill("SIGKILL")
  await exited
  // A restart on a day that has a backup makes none.
  const had = done()
  await start()
  await sleep(4000)
  expect(done()).toEqual(had)
  void request
})

test("an upgrade staged while a backup runs is applied after the backup is complete", async () => {
  writeFileSync(join(data, "backup-hold"), "")
  await start()
  await until(() => tmps().length === 1, 60_000, "a backup under way")
  symlinkSync("releases/x", join(folder, "next"))
  await sleep(6000) // more than the runner's 5 s look
  expect(existsSync(join(folder, "next"))).toBe(true)
  expect(await Promise.race([exited, sleep(10)])).not.toBe(0)
  rmSync(join(data, "backup-hold"))
  expect(
    await Promise.race([exited, sleep(30_000).then(() => "timeout")])
  ).toBe(0)
  expect(done()).toHaveLength(1)
  expect(tmps()).toEqual([])
  expect(existsSync(join(folder, "ready"))).toBe(true)
})

test("without PLATO_SERVICE no backup is made over the same 3 days", async ({
  request,
}) => {
  await start({ service: false })
  const t0 = Date.now()
  for (const d of [0, 1, 2]) {
    await clock(request, t0 + d * DAY)
    await sleep(2500)
  }
  expect(list()).toEqual([])
})

test("a backup restored on a test copy brings back that day's courses and progress, and ChatGPT shows Not connected", async ({
  page,
  request,
}) => {
  await start({ builder: true })
  await connect(page)
  const seed = new Seed(join(data, "plato.db"))
  await page.goto(`${BASE}/new`)
  await page
    .getByLabel("What do you want to learn, and why?")
    .fill("Course about dunes.")
  await page.getByRole("button", { name: "Build course" }).click()
  await until(
    () => seed.builds().some((b) => b.state === "done"),
    120_000,
    "built"
  )
  seed.completeLesson(ENC.id, ENC.lessons[0], 0).close()
  const db = new Database(join(data, "plato.db"))
  const count = (t: string) =>
    (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n
  const before = {
    requests: count("course_request"),
    progress: count("lesson_progress"),
  }
  db.close()
  await clock(request, Date.now() + 5 * DAY) // a backup of a later day sees all of it
  await until(() => done().length >= 2, 60_000, "a later backup")
  const backup = join(backups(), done().at(-1)!)
  child!.kill("SIGKILL")
  await exited
  // The README's steps, on a copy of the folder.
  const copy = join(folder, "copy")
  mkdirSync(join(copy, "data"), { recursive: true })
  execFileSync("cp", ["-R", backup, join(copy, "data/backup")])
  const r = spawnSync(
    "node",
    [join(ROOT, "scripts/db-restore.ts"), join(copy, "data/backup")],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        PLATO_DB_PATH: join(copy, "data/plato.db"),
      },
      encoding: "utf8",
    }
  )
  expect(r.status, r.stderr).toBe(0)
  expect(existsSync(join(copy, "data/plato.db.restore"))).toBe(true)
  const restored = new Database(join(copy, "data/plato.db.restore"), {
    readonly: true,
  })
  expect(
    (
      restored.prepare("SELECT count(*) AS n FROM course_request").get() as {
        n: number
      }
    ).n
  ).toBe(before.requests)
  restored.close()
  // The backup holds no credentials. Started on the copy, Plato applies it.
  expect(existsSync(join(backup, "credentials"))).toBe(false)
  data = join(copy, "data")
  mkdirSync(data, { recursive: true })
  await start()
  await until(() => out.includes("Restored the database"), 60_000, "restore")
  const after = new Database(join(data, "plato.db"), { readonly: true })
  expect(
    (
      after.prepare("SELECT count(*) AS n FROM lesson_progress").get() as {
        n: number
      }
    ).n
  ).toBe(before.progress)
  expect(
    (
      after
        .prepare("SELECT count(*) AS n FROM build WHERE state = 'done'")
        .get() as { n: number }
    ).n
  ).toBeGreaterThan(0)
  after.close()
  expect(readdirSync(join(data, "built", "courses")).length).toBeGreaterThan(0)
  await page.goto(`${BASE}/settings`)
  await expect(page.getByText("Not connected").first()).toBeVisible()
})

test("a page requested while a backup runs answers within twice its time without one, on a database of at least 15 MB (SC-003)", async ({
  request,
}) => {
  await start()
  await until(() => done().length === 1, 60_000, "first backup")
  child!.kill("SIGKILL")
  await exited
  // 120 MB of other data, so a backup takes seconds; the day has its backup.
  const db = new Database(join(data, "plato.db"))
  db.exec("CREATE TABLE pad (x BLOB)")
  const insert = db.prepare("INSERT INTO pad VALUES (randomblob(1048576))")
  for (let i = 0; i < 120; i++) insert.run()
  db.close()
  await start()
  const url = `${BASE}/library`
  const timeOne = async () => {
    const t = performance.now()
    const res = await request.get(url)
    expect(res.ok()).toBe(true)
    await res.body()
    return performance.now() - t
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
  await timeOne() // warm
  const calm: number[] = []
  for (let i = 0; i < 20; i++) calm.push(await timeOne())

  // Each request counted starts and ends while a backup is running.
  const busy: number[] = []
  for (let day = 1; day <= 6 && busy.length < 20; day++) {
    await clock(request, Date.now() + day * DAY)
    await until(() => tmps().length > 0, 30_000, "a backup under way")
    while (busy.length < 20 && tmps().length > 0) {
      const ms = await timeOne()
      if (tmps().length > 0) busy.push(ms)
    }
    await until(() => tmps().length === 0, 60_000, "backup end")
  }
  expect(busy).toHaveLength(20)
  console.log(
    `SC-003: 20 calm requests median ${median(calm).toFixed(1)} ms, 20 during a backup median ${median(busy).toFixed(1)} ms, db ${(statSync(join(data, "plato.db")).size / 1e6).toFixed(0)} MB`
  )
  expect(median(busy)).toBeLessThanOrEqual(2 * median(calm))
})
