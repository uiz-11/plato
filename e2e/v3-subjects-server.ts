// A built server of a spec's own, with its own data, and rows put into it
// (v3 T008).

import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
import { join } from "node:path"

import { expect } from "@playwright/test"
import Database from "better-sqlite3"

import { teacherWorld, TEACHER } from "../test/teacher"
import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

const BUILD = join(import.meta.dirname, "..", ".next/standalone")
export const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer()
    s.once("error", fail)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

export async function startPlato({ hooks = true } = {}) {
  const world = await teacherWorld()
  const port = await freePort()
  const db = join(world.dataDir, "plato.db")
  const child: ChildProcess = spawn(
    process.execPath,
    [join(BUILD, "server.js")],
    {
      cwd: BUILD,
      stdio: "ignore",
      env: {
        ...process.env,
        NODE_ENV: "production",
        HOME: world.home,
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        PLATO_DB_PATH: db,
        PLATO_BUILT_DIR: join(world.dataDir, "built"),
        PLATO_CREDENTIALS_DIR: join(world.dataDir, "credentials"),
        PLATO_PASSCODE: E2E_PASSCODE,
        PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
        PLATO_TEST_HOOKS: hooks ? "1" : "",
        PLATO_TIME_ZONE: "UTC",
        PLATO_CLAUDE: world.program,
        PLATO_TEACHER: TEACHER,
      },
    }
  )
  const url = `http://127.0.0.1:${port}`
  await expect
    .poll(
      () =>
        fetch(`${url}/unlock`).then(
          (r) => r.status,
          () => 0
        ),
      { timeout: 60_000 }
    )
    .toBe(200)
  return {
    url,
    db,
    async close() {
      child.kill("SIGKILL")
      await world.close()
    },
  }
}

export interface Said {
  who: "learner" | "tutor"
  kind?: "text" | "question" | "diagram"
  words: string
  at: number
}

/** One subject with its chat; `said` is one answer's worth for the teacher. */
export function seed(
  path: string,
  id: string,
  name: string | null,
  made: number,
  said: Said[] = []
) {
  const db = new Database(path)
  db.prepare(
    "insert into subject (id, name, created_at, last_worked_at) values (?, ?, ?, ?)"
  ).run(id, name, made, made)
  db.prepare(
    "insert into lesson (id, subject_id, number, session_id, created_at) values (?, ?, 1, ?, ?)"
  ).run(`chat-${id}`, id, `session-${id}`, made)
  db.prepare(
    "insert into turn (id, lesson_id, seq, after_entry_id, state, started_at) values (?, ?, 1, 0, 'done', ?)"
  ).run(`turn-${id}`, `chat-${id}`, made)
  for (const s of said) {
    const kind = s.kind ?? "text"
    db.prepare(
      "insert into entry (lesson_id, who, kind, body, turn_id, created_at) values (?, ?, ?, ?, ?, ?)"
    ).run(
      `chat-${id}`,
      s.who,
      kind,
      JSON.stringify(
        kind === "diagram" ? { description: s.words } : { text: s.words }
      ),
      s.who === "tutor" ? `turn-${id}` : null,
      s.at
    )
  }
  db.close()
}
