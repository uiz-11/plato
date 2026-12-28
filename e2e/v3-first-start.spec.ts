import { spawn, type ChildProcess } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { expect, test } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// v3 T009: the first start of v3 on v2.3's data, with the built server as the
// service runs it. The removal itself is tested in lib/upgrade/to-v3.test.ts;
// here, that the start calls it, when, and that nothing goes to ChatGPT.

test.skip(({ isMobile }) => isMobile, "no phone view")
test.setTimeout(180_000)

const ROOT = join(import.meta.dirname, "..")
const V3 = join(ROOT, ".next/standalone")
// A built v2.3, to see that the same data and recorder do show requests there.
const V23 = process.env.PLATO_V23_BUILD
const LAST_OF_V23 = "0019_v2_4_lookup"
// In every value from before v3, and in none of a chat's.
const OLD = "old-482913"
const ACCOUNT = "0b7f7a52-3c1c-4b3e-9d53-0f2f6a1f0c11"
const MODEL = { slug: "gpt-fake-1", display_name: "1", visibility: "list" }
const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }

let dir: string
let data: string
let credentials: string
let record: string
let child: ChildProcess | null = null
let out = ""
let base = ""
let provider: Server
let asked: { path: string; body: string }[]

test.beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "plato-first-start-")))
  data = join(dir, "data")
  credentials = join(data, "credentials")
  record = join(dir, "connections.jsonl")
  mkdirSync(data)
  // In ChatGPT's place: it writes down each request, names one model and fails
  // the rest.
  asked = []
  provider = createServer((req, res) => {
    let body = ""
    req.on("data", (d) => (body += d))
    req.on("end", () => {
      asked.push({ path: req.url ?? "", body })
      if (req.url !== "/v1/models") return void res.writeHead(500).end()
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ models: [MODEL] }))
    })
  })
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", r))
})
test.afterEach(async () => {
  await stop()
  provider.closeAllConnections()
  await new Promise((r) => provider.close(r))
  rmSync(dir, { recursive: true, force: true })
})

const portOf = (s: Server) => (s.address() as AddressInfo).port
async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r))
  const port = portOf(s)
  await new Promise((r) => s.close(r))
  return port
}
const ended = () =>
  child !== null && (child.exitCode !== null || child.signalCode !== null)

async function run(extra: Record<string, string> = {}, build = V3) {
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  out = ""
  child = spawn(process.execPath, [join(build, "server.js")], {
    cwd: build,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      NODE_ENV: "production",
      NODE_OPTIONS: `--import ${join(ROOT, "test/record-connections.mjs")}`,
      PLATO_RECORD_FILE: record,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      PLATO_SERVICE: "1",
      PLATO_DB_PATH: join(data, "plato.db"),
      PLATO_BUILT_DIR: join(data, "built"),
      PLATO_CREDENTIALS_DIR: credentials,
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TIME_ZONE: "UTC",
      PLATO_TEST_HOOKS: "1",
      PLATO_WORKER_TICK_MS: "1000",
      PLATO_BACKUP_CHECK_MS: "500",
      PLATO_CLAUDE: join(dir, "no-claude"),
      PLATO_CHATGPT_FAKE_URL: `http://127.0.0.1:${portOf(provider)}`,
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout!.on("data", (d) => (out += d))
  child.stderr!.on("data", (d) => (out += d))
}
async function stop() {
  if (child && !ended()) {
    const gone = new Promise((r) => child!.once("exit", r))
    child.kill("SIGKILL")
    await gone
  }
  child = null
}
const isUp = () =>
  expect
    .poll(
      () =>
        fetch(`${base}/unlock`).then(
          (r) => r.status,
          () => (ended() ? `ended: ${out}` : 0)
        ),
      { timeout: 60_000 }
    )
    .toBe(200)

/** Runs `f` on the database, beside a server or not. */
function onDb<T>(f: (db: Database.Database) => T): T {
  const db = new Database(join(data, "plato.db"))
  db.pragma("busy_timeout = 5000")
  db.pragma("foreign_keys = ON")
  try {
    return f(db)
  } finally {
    db.close()
  }
}
const ids = () =>
  onDb((db) =>
    db
      .prepare("SELECT id FROM subject WHERE id <> 'reviews' ORDER BY id")
      .pluck()
      .all()
  )

/** v2.3's database: its migrations and no later one. */
function emptyV23() {
  const folder = join(dir, "migrations")
  cpSync(join(ROOT, "lib/db/migrations"), folder, { recursive: true })
  const path = join(folder, "meta/_journal.json")
  const journal = JSON.parse(readFileSync(path, "utf8")) as {
    entries: { tag: string }[]
  }
  const last = journal.entries.findIndex((e) => e.tag === LAST_OF_V23)
  expect(last).toBeGreaterThan(0)
  journal.entries.length = last + 1
  writeFileSync(path, JSON.stringify(journal))
  onDb((db) => migrate(drizzle(db), { migrationsFolder: folder }))
}

/** A lesson that waits for its note, one that waits to be prepared, and a sign-in. */
function putOld() {
  const now = Date.now()
  onDb((db) =>
    db.exec(`
    INSERT INTO subject (id, name, left_out, created_at, last_worked_at)
      VALUES ('o1', '${OLD} note', '', ${now}, ${now}), ('o2', '${OLD} prepare', '', ${now}, ${now});
    INSERT INTO point (id, subject_id, position, text)
      VALUES ('op1', 'o1', 1, '${OLD} note'), ('op2', 'o2', 1, '${OLD} prepare');
    INSERT INTO lesson (id, subject_id, number, title, agreed_at, started_at, ended_at, created_at)
      VALUES ('ol1', 'o1', 1, '${OLD} note', ${now}, ${now}, ${now}, ${now}),
             ('ol2', 'o2', 1, '${OLD} prepare', ${now}, NULL, NULL, ${now});
    INSERT INTO entry (lesson_id, who, kind, body, turn_id, created_at)
      VALUES ('ol1', 'learner', 'text', '{"text":"${OLD}"}', NULL, ${now});
    INSERT INTO tutor_memory (kind, text, tutor_lines, updated_at)
      VALUES ('learner', '${OLD}', '[]', 1), ('notes', '${OLD}', '[]', 1)
      ON CONFLICT (kind) DO UPDATE SET text = excluded.text;
    INSERT INTO chatgpt_registration
        (id, client_id, subject, email, name, state, plan_usage, created_at, updated_at)
      VALUES ('${ACCOUNT}', 'oaiapp_test', 'u1', '${OLD}@example.com', '${OLD}', 'ready', 1, ${now}, ${now});
    INSERT INTO chatgpt_connection (id, active_registration_id, updated_at)
      VALUES (1, '${ACCOUNT}', ${now})
      ON CONFLICT (id) DO UPDATE SET active_registration_id = excluded.active_registration_id;
  `)
  )
  mkdirSync(credentials, { recursive: true, mode: 0o700 })
  writeFileSync(
    join(credentials, `${ACCOUNT}.json`),
    JSON.stringify({
      issuer: "https://auth.openai.com",
      subject: "u1",
      email: `${OLD}@example.com`,
      client_id: "oaiapp_test",
      ext_agent_host_id: "urn:uuid:00000000-0000-4000-8000-000000000000",
      id_token: null,
      access_token: "a",
      refresh_token: "r",
      token_type: "Bearer",
      expires_in: 3600,
      scopes: [],
      saved_at: new Date().toISOString(),
      earliest_refresh_at: null,
    }),
    { mode: 0o600 }
  )
}

/** A chat, as v3 saves it. Needs v3's columns. */
const putChat = () =>
  onDb((db) =>
    db.exec(`
    INSERT INTO subject (id, name, left_out, created_at, last_worked_at)
      VALUES ('c1', 'Go', '', 7, 8);
    INSERT INTO lesson (id, subject_id, number, session_id, created_at)
      VALUES ('cl1', 'c1', 1, 's1', 7);
  `)
  )

let marks = 0
/** A turn no process runs: the worker's next look marks it failed. */
function putMark(): () => boolean {
  const id = `mark-${++marks}`
  onDb((db) =>
    db
      .prepare(
        "INSERT INTO turn (id, lesson_id, seq, state, started_at) VALUES (?, 'cl1', ?, 'running', 1)"
      )
      .run(id, marks)
  )
  return () =>
    onDb((db) =>
      db.prepare("SELECT state FROM turn WHERE id = ?").pluck().get(id)
    ) === "failed"
}
async function threeLooks() {
  for (let i = 0; i < 3; i++) {
    const seen = putMark()
    await expect.poll(seen, { timeout: 20_000 }).toBe(true)
  }
}

const signIn = () => (existsSync(credentials) ? readdirSync(credentials) : [])
const backups = () => {
  const d = join(data, "backups")
  return existsSync(d) ? readdirSync(d) : []
}
/** Every file under the data folder, backups too, that holds an old value. */
function filesWithOld(): string[] {
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]
    )
  return walk(data)
    .filter((f) => readFileSync(f).includes(OLD))
    .map((f) => relative(data, f))
}

interface Line {
  loaded?: true
  to?: string
  lookup?: string
}
const lines = () =>
  readFileSync(record, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Line)
/** What the server's process connected to, or looked up, but Plato itself. */
const connections = () => {
  const all = lines()
  expect(all[0]).toMatchObject({ loaded: true })
  return all
    .filter((l) => !l.loaded)
    .map((l) => l.to ?? l.lookup!)
    .filter((to) => to !== new URL(base).host)
}
async function openPages() {
  for (const path of ["/", "/settings"]) {
    const res = await fetch(base + path, { headers: AUTH })
    await res.text()
    expect(res.status, path).toBe(200)
  }
}

/** v2.3's data in v3's database, with a chat beside it: a start cut short left it. */
async function halfway() {
  emptyV23()
  await run()
  await isUp()
  await stop()
  rmSync(join(data, "backups"), { recursive: true, force: true })
  putChat()
  putOld()
}

for (const [point, cut] of [
  ["rows deleted", { subjects: ["c1", "o1", "o2"], files: 1 }],
  ["rows gone", { subjects: ["c1"], files: 1 }],
  ["tidied", { subjects: ["c1"], files: 1 }],
  ["sign-in file gone", { subjects: ["c1"], files: 0 }],
  ["removed", { subjects: ["c1"], files: 0 }],
] as const)
  test(`a start killed at "${point}" is finished by the next one`, async () => {
    await halfway()
    expect(filesWithOld()).not.toEqual([])
    await run({ PLATO_UPGRADE_STOP: point })
    await expect.poll(ended, { timeout: 60_000 }).toBe(true)
    expect(child!.signalCode, out).toBe("SIGKILL")
    expect(ids()).toEqual(cut.subjects)
    expect(signIn()).toHaveLength(cut.files)
    expect(backups()).toEqual([])

    await run()
    await isUp()
    expect(ids()).toEqual(["c1"])
    expect(signIn()).toEqual([])
    expect(filesWithOld()).toEqual([])
  })

test("a removal that fails stops the start before the daily backup and the worker", async () => {
  await halfway()
  const looked = putMark()
  onDb((db) =>
    db.exec(`CREATE TRIGGER no BEFORE DELETE ON chatgpt_registration
               BEGIN SELECT RAISE(ABORT, '${OLD}'); END`)
  )
  await run()
  await expect.poll(ended, { timeout: 60_000 }).toBe(true)
  expect(child!.exitCode, out).toBe(1)
  expect(out).toContain("Removing what is from before v3 failed at start-up")
  expect(out).not.toContain(OLD)
  expect(ids()).toEqual(["c1", "o1", "o2"])
  expect(signIn()).toHaveLength(1)
  expect(looked()).toBe(false)
  expect(backups()).toEqual([])

  // Once it can, the same data starts, and both do run.
  onDb((db) => db.exec("DROP TRIGGER no"))
  await run()
  await isUp()
  await expect.poll(looked, { timeout: 20_000 }).toBe(true)
  await expect
    .poll(() => backups().filter((n) => !n.endsWith(".tmp")).length, {
      timeout: 30_000,
    })
    .toBe(1)
  expect(ids()).toEqual(["c1"])
  expect(filesWithOld()).toEqual([])
})

test("v3 asks ChatGPT nothing: not for v2.3's data, nor when it is put back (no request)", async () => {
  emptyV23()
  putOld()
  await run()
  await isUp()
  expect(ids()).toEqual([])
  expect(signIn()).toEqual([])
  putChat()
  await threeLooks()
  await openPages()
  expect(connections()).toEqual([])

  putOld()
  await threeLooks()
  await openPages()
  await threeLooks()
  expect(ids()).toEqual(["c1", "o1", "o2"])
  expect(connections()).toEqual([])
  expect(asked).toEqual([])
})

test("on v2.3 the same data asks ChatGPT for the note and for the preparing", async () => {
  test.skip(!V23, "needs PLATO_V23_BUILD, the standalone folder of v2.3")
  emptyV23()
  putOld()
  await run({}, V23)
  await isUp()
  for (const what of ["note", "prepare"])
    await expect
      .poll(() => asked.some((a) => a.body.includes(`${OLD} ${what}`)), {
        timeout: 60_000,
        message: what,
      })
      .toBe(true)
  expect(connections()).toContain(`127.0.0.1:${portOf(provider)}`)
})

test("the recorder writes down a request, by address and by name", async () => {
  const child = spawn(
    process.execPath,
    [
      "--import",
      join(ROOT, "test/record-connections.mjs"),
      "-e",
      `const p = ${portOf(provider)}
       fetch("http://127.0.0.1:" + p).then(() => fetch("http://localhost:" + p)).catch(() => {})`,
    ],
    { env: { ...process.env, NODE_OPTIONS: "", PLATO_RECORD_FILE: record } }
  )
  await new Promise((r) => child.once("exit", r))
  const to = lines().map((l) => l.to ?? l.lookup)
  expect(to).toContain(`127.0.0.1:${portOf(provider)}`)
  expect(to).toContain(`localhost:${portOf(provider)}`)
})

test("the ways into ChatGPT outside the pages are gone", async () => {
  await run()
  await isUp()
  const path = "/auth/callback?state=s&code=c"
  const locked = await fetch(base + path, { redirect: "manual" })
  expect(locked.status).toBe(307)
  expect(new URL(locked.headers.get("location")!, base).pathname).toBe(
    "/unlock"
  )
  const open = await fetch(base + path, { headers: AUTH, redirect: "manual" })
  expect(open.status).toBe(404)

  const { scripts } = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8")
  ) as { scripts: Record<string, string> }
  expect(scripts).toHaveProperty("db:backup")
  expect(Object.keys(scripts).filter((n) => /chatgpt/i.test(n))).toEqual([])
  for (const d of [join(ROOT, "scripts"), join(V3, "scripts")]) {
    const files = readdirSync(d, { recursive: true }).map(String)
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((f) => /chatgpt/i.test(f))).toEqual([])
  }
})
