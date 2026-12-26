import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { expect, test } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// What holds for the built server as it is run for real, with no test hooks
// (v3 T011: these were CI's checks on the Docker image).

test.skip(({ isMobile }) => isMobile, "no phone view")

const ROOT = join(import.meta.dirname, "..")
const BUILD = join(ROOT, ".next/standalone")
const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }

let dir: string
let db: string
let child: ChildProcess | null = null
let out = ""

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-built-"))
  db = join(dir, "data", "plato.db")
  mkdirSync(join(dir, "data"))
  out = ""
})
test.afterEach(async () => {
  await stop()
  rmSync(dir, { recursive: true, force: true })
})

/** Only what a real start needs: nothing of the shell's `PLATO_*`. */
const env = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH,
  HOME: dir,
  NODE_ENV: "production" as const,
  HOSTNAME: "127.0.0.1",
  PLATO_DB_PATH: db,
  PLATO_PASSCODE: E2E_PASSCODE,
  PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
  PLATO_TIME_ZONE: "UTC",
  ...extra,
})

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer()
    s.once("error", fail)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

function run(extra: Record<string, string>) {
  child = spawn(process.execPath, [join(BUILD, "server.js")], {
    cwd: BUILD,
    env: env(extra),
  })
  child.stdout!.on("data", (d) => (out += d))
  child.stderr!.on("data", (d) => (out += d))
  return child
}
const ended = () => child!.exitCode !== null || child!.signalCode !== null

async function start(extra: Record<string, string> = {}) {
  const port = await freePort()
  run({ PORT: String(port), ...extra })
  const url = `http://127.0.0.1:${port}`
  await expect
    .poll(
      () =>
        fetch(`${url}/unlock`).then(
          (r) => r.status,
          () => (ended() ? `ended: ${out}` : 0)
        ),
      { timeout: 60_000 }
    )
    .toBe(200)
  return url
}

async function stop() {
  if (child && !ended()) {
    const gone = new Promise((r) => child!.once("exit", r))
    child.kill("SIGKILL")
    await gone
  }
  child = null
}

function onDb<T>(path: string, f: (db: Database.Database) => T): T {
  const open = new Database(path, { fileMustExist: true })
  open.pragma("busy_timeout = 5000")
  try {
    return f(open)
  } finally {
    open.close()
  }
}
/** With a chat: a start removes a subject that has none (v3 D115). */
const addSubject = (id: string, name: string) =>
  onDb(db, (d) => {
    const now = Date.now()
    d.prepare(
      "INSERT INTO subject (id, name, left_out, created_at, last_worked_at) VALUES (?, ?, '', ?, ?)"
    ).run(id, name, now, now)
    d.prepare(
      "INSERT INTO lesson (id, subject_id, number, session_id, created_at) VALUES (?, ?, 1, ?, ?)"
    ).run(`${id}-chat`, id, `${id}-session`, now)
  })

/** The first page's words, read past the passcode. */
async function home(url: string) {
  const r = await fetch(`${url}/`, { headers: AUTH })
  expect(r.status).toBe(200)
  return r.text()
}

/** `db:backup` and `db:restore` as the build ships them. */
function script(name: "db-backup" | "db-restore", path: string, arg?: string) {
  const r = spawnSync(
    process.execPath,
    [join(BUILD, `scripts/${name}.ts`), ...(arg ? [arg] : [])],
    { cwd: BUILD, env: env({ PLATO_DB_PATH: path }), encoding: "utf8" }
  )
  expect(r.status, r.stderr).toBe(0)
}

test("without a passcode it does not start, and says why", async () => {
  run({ PORT: String(await freePort()), PLATO_PASSCODE: "" })
  await expect.poll(ended, { timeout: 30_000 }).toBe(true)
  expect(child!.exitCode, out).toBe(1)
  expect(out).toContain("Plato cannot start")
  expect(out).toContain("PLATO_PASSCODE is not set")
  expect(existsSync(db)).toBe(false)
})

test("a first start migrates a new database, and home is locked", async () => {
  expect(existsSync(db)).toBe(false)
  const url = await start()
  expect(
    onDb(db, (d) =>
      d
        .prepare(
          "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'subject'"
        )
        .pluck()
        .get()
    )
  ).toBe(1)
  const locked = await fetch(`${url}/`, { redirect: "manual" })
  expect(locked.status).toBe(307)
  expect(new URL(locked.headers.get("location")!, url).pathname).toBe("/unlock")
  expect(await home(url)).toContain("No subjects yet")
})

test("the addresses of the tests are not found without the hooks", async () => {
  const folders = (path: string) =>
    readdirSync(join(ROOT, path), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  const routes = folders("app/api/test").map((n) => [`/api/test/${n}`, "POST"])
  const pages = folders("app/test").map((n) => [`/test/${n}`, "GET"])
  expect(routes.length).toBeGreaterThan(0)
  expect(pages.length).toBeGreaterThan(0)
  const statuses = async (url: string) => {
    const found: Record<string, number> = {}
    for (const [path, method] of [...routes, ...pages])
      found[path] = (
        await fetch(url + path, { method, headers: AUTH, redirect: "manual" })
      ).status
    return found
  }

  const without = await statuses(await start())
  for (const [path, status] of Object.entries(without))
    expect(status, path).toBe(404)
  await stop()
  // The control: with the hooks each of them is there.
  const hooked = await statuses(await start({ PLATO_TEST_HOOKS: "1" }))
  for (const [path, status] of Object.entries(hooked))
    expect(status, path).not.toBe(404)
})

test("data stays through a restart, and a backup restores", async () => {
  let url = await start()
  addSubject("s-dunes", "Drill Dunes")
  // A sign-in file, which no backup may hold.
  mkdirSync(join(dir, "data/credentials"), { recursive: true })
  writeFileSync(join(dir, "data/credentials/drill.json"), "{}")

  await stop()
  url = await start()
  expect(await home(url)).toContain("Drill Dunes")

  script("db-backup", db)
  const made = readdirSync(join(dir, "data/backups")).filter(
    (n) => n.startsWith("plato-") && !n.endsWith(".tmp")
  )
  expect(made.length).toBeGreaterThan(0)
  const backup = join(dir, "data/backups", made.sort().at(-1)!)
  expect(readdirSync(backup, { recursive: true }).join(" ")).not.toContain(
    "drill.json"
  )
  addSubject("s-tides", "Drill Tides")
  expect(await home(url)).toContain("Drill Tides")

  script("db-restore", db, backup)
  await stop()
  url = await start()
  expect(out).toContain("Restored the database")
  const after = await home(url)
  expect(after).toContain("Drill Dunes")
  expect(after).not.toContain("Drill Tides")
  expect(
    readdirSync(join(dir, "data")).filter((n) =>
      n.startsWith("plato.db.pre-restore-")
    )
  ).not.toEqual([])

  // Onto an empty folder, as after a lost disk.
  await stop()
  const fresh = join(dir, "fresh", "plato.db")
  mkdirSync(join(dir, "fresh"))
  script("db-restore", fresh, backup)
  db = fresh
  url = await start()
  expect(await home(url)).toContain("Drill Dunes")
  expect(existsSync(join(dir, "fresh/credentials/drill.json"))).toBe(false)
})
