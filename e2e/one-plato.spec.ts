import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// v1.6 T001 (FR-004; plan: One Plato per database), with the built server.

const root = join(import.meta.dirname, "..")
const BUILD = join(root, ".next/standalone")
const LIMIT = 10_000

interface Server {
  child: ChildProcess
  url: string
  output: () => string
}

let dir: string
let servers: Server[]

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-e2e-one-"))
  servers = []
})
test.afterEach(async () => {
  for (const s of servers) await kill(s)
  rmSync(dir, { recursive: true, force: true })
})

const envFor = (dbPath: string) => ({
  ...process.env,
  NODE_ENV: "production" as const,
  PLATO_DB_PATH: dbPath,
  PLATO_BUILT_DIR: `${dbPath}.built`,
  PLATO_CREDENTIALS_DIR: `${dbPath}.credentials`,
  PLATO_PASSCODE: E2E_PASSCODE,
  PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
  PLATO_TEST_HOOKS: "1",
  PLATO_TIME_ZONE: "UTC",
})

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer()
    s.once("error", fail)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })
}

async function start(dbPath: string, build = BUILD): Promise<Server> {
  const port = await freePort()
  const child = spawn(process.execPath, [join(build, "server.js")], {
    cwd: build,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...envFor(dbPath), PORT: String(port), HOSTNAME: "127.0.0.1" },
  })
  let output = ""
  child.stdout!.on("data", (d) => (output += d))
  child.stderr!.on("data", (d) => (output += d))
  const server = {
    child,
    url: `http://127.0.0.1:${port}`,
    output: () => output,
  }
  servers.push(server)
  return server
}

const running = (s: Server) =>
  s.child.exitCode === null && s.child.signalCode === null

/** The first page, read past the passcode: Plato answers. */
async function firstPage(s: Server): Promise<void> {
  const response = await fetch(`${s.url}/`, {
    headers: { authorization: `Bearer ${E2E_PASSCODE}` },
  })
  expect(response.status).toBe(200)
}

async function untilUp(s: Server, timeout = 60_000): Promise<void> {
  await expect
    .poll(
      async () => {
        if (!running(s)) throw new Error(`The server exited:\n${s.output()}`)
        return fetch(`${s.url}/unlock`).then(
          (r) => r.status,
          () => 0
        )
      },
      { timeout, intervals: [100] }
    )
    .toBe(200)
}

async function kill(s: Server): Promise<void> {
  if (!running(s)) return
  const exited = new Promise((r) => s.child.once("exit", r))
  s.child.kill("SIGKILL")
  await exited
}

function addSubject(dbPath: string, id: string, name: string): void {
  const db = new Database(dbPath, { fileMustExist: true, timeout: 5000 })
  const at = Date.now()
  db.prepare(
    "INSERT INTO subject (id, name, left_out, created_at, last_worked_at) VALUES (?, ?, '', ?, ?)"
  ).run(id, name, at, at)
  // With its chat: a start removes a subject that has none (v3 D115).
  db.prepare(
    "INSERT INTO lesson (id, subject_id, number, session_id, created_at) VALUES (?, ?, 1, ?, ?)"
  ).run(`chat-${id}`, id, `session-${id}`, at)
  db.close()
}

/** The names of the subjects in a database. */
function subjects(dbPath: string): string[] {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    return db
      .prepare("SELECT name FROM subject WHERE id <> 'reviews' ORDER BY name")
      .pluck()
      .all() as string[]
  } finally {
    db.close()
  }
}

/** The schema and every row, WAL included. */
function contents(dbPath: string): Record<string, unknown> {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const schema = db
      .prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name")
      .all() as { type: string; name: string }[]
    const rows = schema
      .filter((o) => o.type === "table")
      .map((o) => [o.name, db.prepare(`SELECT * FROM "${o.name}"`).all()])
    return { schema, ...Object.fromEntries(rows) }
  } finally {
    db.close()
  }
}

/** A copy of the build with one more migration, which adds `next_release`. */
function nextRelease(): string {
  const build = join(dir, "next-release")
  cpSync(BUILD, build, { recursive: true, verbatimSymlinks: true })
  const migrations = join(build, "lib/db/migrations")
  const file = join(migrations, "meta/_journal.json")
  const journal = JSON.parse(readFileSync(file, "utf8")) as {
    entries: { idx: number; when: number; tag: string }[]
  }
  const last = journal.entries.at(-1)!
  const tag = "9999_next_release"
  journal.entries.push({
    ...last,
    idx: last.idx + 1,
    when: last.when + 1,
    tag,
  })
  writeFileSync(file, JSON.stringify(journal))
  writeFileSync(
    join(migrations, `${tag}.sql`),
    "CREATE TABLE next_release (v integer);"
  )
  return build
}

/** Runs an operator script against `dbPath`, as the README does. */
const script = (dbPath: string, name: string, arg: string) =>
  execFileSync(process.execPath, [join("scripts", name), arg], {
    cwd: root,
    env: envFor(dbPath),
    encoding: "utf8",
  })

test("a second server on the same database exits and changes nothing", async () => {
  test.setTimeout(180_000)
  const dbPath = join(dir, "plato.db")
  const build = nextRelease()
  const first = await start(dbPath)
  await untilUp(first)

  // Backed up and staged with the server running; "After" is not in the backup.
  addSubject(dbPath, "r-before", "Before the backup")
  script(dbPath, "db-backup.ts", join(dir, "backup"))
  addSubject(dbPath, "r-after", "After the backup")
  script(dbPath, "db-restore.ts", join(dir, "backup"))
  const staged = `${dbPath}.restore`
  const stagedBytes = readFileSync(staged)
  const before = contents(dbPath)
  // The two added here, and Reviews.
  expect(before.subject).toHaveLength(3)

  const started = Date.now()
  const second = await start(dbPath, build)
  await expect
    .poll(() => running(second), { timeout: LIMIT, intervals: [50] })
    .toBe(false)
  expect(Date.now() - started).toBeLessThan(LIMIT)
  expect(second.child.exitCode).toBe(1)
  expect(second.output()).toContain("another Plato is using the data")

  expect(contents(dbPath)).toEqual(before)
  expect(readFileSync(staged).equals(stagedBytes)).toBe(true)
  for (const folder of [
    `${dbPath}.built.restore`,
    join(dir, "course-sources.restore"),
  ])
    expect(existsSync(folder), folder).toBe(true)
  await firstPage(first)

  // Alone, the same copy does restore and migrate.
  await kill(first)
  const alone = await start(dbPath, build)
  await untilUp(alone)
  expect(existsSync(staged)).toBe(false)
  const after = contents(dbPath)
  expect(after).toHaveProperty("next_release")
  expect(after.subject).toEqual([
    expect.objectContaining({ id: "reviews" }),
    expect.objectContaining({ id: "r-before" }),
  ])
  await firstPage(alone)
})

test("a server starts at once after the one before it is killed", async () => {
  test.setTimeout(120_000)
  const dbPath = join(dir, "plato.db")
  const first = await start(dbPath)
  await untilUp(first)
  addSubject(dbPath, "r-kept", "Kept through a kill")
  await kill(first)
  expect(first.child.signalCode).toBe("SIGKILL")

  const started = Date.now()
  const next = await start(dbPath)
  await untilUp(next, LIMIT)
  await firstPage(next)
  expect(subjects(dbPath)).toEqual(["Kept through a kill"])
  expect(Date.now() - started).toBeLessThan(LIMIT)
})

test("two servers run on two databases in one folder", async () => {
  test.setTimeout(120_000)
  const paths = ["one", "two"].map((name) => join(dir, `${name}.db`))
  const both = [await start(paths[0]), await start(paths[1])]
  for (const [i, server] of both.entries()) {
    await untilUp(server)
    addSubject(paths[i], "r-own", `Only in ${i}`)
  }
  for (const [i, server] of both.entries()) {
    await firstPage(server)
    expect(subjects(paths[i])).toEqual([`Only in ${i}`])
    expect(running(server)).toBe(true)
  }
})
