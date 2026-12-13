import { spawn, type ChildProcess } from "node:child_process"
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"
import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"

import { E2E_COOKIE_SECRET, E2E_PASSCODE, fakeChatGPTURL } from "./auth"
import { Seed } from "./seed"

// v1.5 T001 (plan: Retire the operator build): `/api/pipeline/*` is gone, and
// a v1.4 database with operator builds and a reserved request upgrades
// through migration 0011 to three requests the learner can build.

const root = join(import.meta.dirname, "..")

test("the pipeline routes answer 404", async ({ request }) => {
  const auth = { authorization: `Bearer ${E2E_PASSCODE}` }
  for (const url of [
    "/api/pipeline/requests",
    "/api/pipeline/requests/6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b",
  ]) {
    expect((await request.get(url, { headers: auth })).status(), url).toBe(404)
    expect(
      (await request.post(url, { headers: auth, data: {} })).status(),
      url
    ).toBe(404)
  }
})

// --- A server of its own on a v1.4 database --------------------------------

const HELD = "Glaciers of the Andes, for a hiking trip"
const OP_BUILDING = "Salt marshes and the tide"
const OP_DONE = "How lighthouse lenses bend light"

/** A database migrated as v1.4 shipped: up to 0010, with v1.4's rows. */
function v14Database(dir: string): string {
  const folder = join(dir, "migrations")
  cpSync(join(root, "lib/db/migrations"), folder, { recursive: true })
  const journalFile = join(folder, "meta", "_journal.json")
  const journal = JSON.parse(readFileSync(journalFile, "utf8")) as {
    entries: { idx: number }[]
  }
  journal.entries = journal.entries.filter((e) => e.idx <= 10)
  writeFileSync(journalFile, JSON.stringify(journal))
  const path = join(dir, "plato.db")
  const sqlite = new Database(path)
  try {
    migrate(drizzle({ client: sqlite }), { migrationsFolder: folder })
    const now = Date.now()
    const ins = sqlite.prepare(
      "INSERT INTO course_request (id, text, created_at, operator_reserved_at) VALUES (?, ?, ?, ?)"
    )
    ins.run("r-held", HELD, now - 3_000, now - 2_000)
    ins.run("r-op-building", OP_BUILDING, now - 2_000, null)
    ins.run("r-op-done", OP_DONE, now - 1_000, null)
    sqlite
      .prepare(
        `INSERT INTO build (id, seq, request_id, origin, state, stage, queue_order,
           target_kind, created_at, started_at, updated_at)
         VALUES ('b-op-building', 1, 'r-op-building', 'operator', 'building',
           'research', 1, 'outline', ?, ?, ?)`
      )
      .run(now, now, now)
    // Its course went to the operator's content folder, not the app's roots.
    sqlite
      .prepare(
        `INSERT INTO build (id, seq, request_id, origin, state, stage, course_id,
           target_kind, created_at, finished_at, updated_at)
         VALUES ('b-op-done', 2, 'r-op-done', 'operator', 'done', 'publish',
           'lenses-e5f6', 'outline', ?, ?, ?)`
      )
      .run(now, now, now)
  } finally {
    sqlite.close()
  }
  return path
}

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

async function startServer(
  dbPath: string,
  port: number
): Promise<ChildProcess> {
  const child = spawn(process.execPath, [".next/standalone/server.js"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      PLATO_DB_PATH: dbPath,
      PLATO_CONTENT_DIR: join(root, "e2e/fixtures/content"),
      PLATO_BUILT_DIR: `${dbPath}.built`,
      PLATO_CREDENTIALS_DIR: `${dbPath}.credentials`,
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TEST_HOOKS: "1",
      PLATO_CHATGPT_FAKE_URL: new URL(fakeChatGPTURL).origin,
      PLATO_BUILDER_FIXTURE: "leap-years",
      PLATO_TIME_ZONE: "UTC",
    },
  })
  let output = ""
  child.stdout!.on("data", (d) => (output += d))
  child.stderr!.on("data", (d) => (output += d))
  const deadline = Date.now() + 60_000
  for (;;) {
    if (child.exitCode !== null)
      throw new Error(`The server exited:\n${output}`)
    try {
      if ((await fetch(`http://127.0.0.1:${port}/unlock`)).ok) return child
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) {
      child.kill()
      throw new Error(`The server did not start:\n${output}`)
    }
    await new Promise((r) => setTimeout(r, 250))
  }
}

const requestTiles = (page: Page) =>
  page
    .getByRole("region", { name: "Requests" })
    .locator("[data-slot=request-tile]")

test("a v1.4 database upgrades to three Not started requests that Build course builds", async ({
  page,
}) => {
  test.setTimeout(420_000)
  const dir = mkdtempSync(join(tmpdir(), "plato-e2e-v14-"))
  const dbPath = v14Database(dir)
  const port = await freePort()
  const server = await startServer(dbPath, port)
  const base = `http://127.0.0.1:${port}`
  const seed = new Seed(dbPath)
  try {
    await fetch(fakeChatGPTURL, {
      method: "POST",
      body: JSON.stringify({ reset: true }),
    })
    // Not connected yet: the requests show as they are after 0011.
    seed.chatgpt({ offerSeen: true })
    for (const path of ["/", "/library"]) {
      await page.goto(`${base}${path}`)
      const tiles = requestTiles(page)
      await expect(tiles).toHaveCount(3)
      for (const text of [HELD, OP_BUILDING, OP_DONE])
        await expect(tiles.filter({ hasText: text })).toContainText(
          "Not started"
        )
      await expect(page.locator("#main")).not.toContainText(/operator/i)
    }

    await page.goto(`${base}/settings`)
    await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
    await page
      .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
      .getByRole("button", { name: "Got it" })
      .click()

    await page.goto(`${base}/`)
    for (const text of [HELD, OP_BUILDING, OP_DONE]) {
      const tile = requestTiles(page).filter({ hasText: text })
      await tile.getByRole("button", { name: "Request actions" }).click()
      await page.getByRole("menuitem", { name: "Build course" }).click()
      await expect(tile).toHaveCount(0)
      await expect(page.getByRole("menu")).toHaveCount(0)
    }

    // Each builds with the fixture builder and publishes its outline.
    const db = new Database(dbPath, { readonly: true })
    try {
      await expect
        .poll(
          () =>
            (
              db
                .prepare(
                  `SELECT request_id AS r FROM build
                   WHERE origin = 'app' AND target_kind = 'outline' AND state = 'done'
                   ORDER BY request_id`
                )
                .all() as { r: string }[]
            ).map((b) => b.r),
          { timeout: 360_000, intervals: [2_000] }
        )
        .toEqual(["r-held", "r-op-building", "r-op-done"])
    } finally {
      db.close()
    }
  } finally {
    seed.close()
    if (server.exitCode === null) {
      const exited = new Promise((r) => server.once("exit", r))
      server.kill()
      await exited
    }
    rmSync(dir, { recursive: true, force: true })
  }
})
