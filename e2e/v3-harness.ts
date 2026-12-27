import { spawn, type ChildProcess } from "node:child_process"
import { createServer } from "node:net"
import { join } from "node:path"

import { expect, test } from "@playwright/test"

import { teacherWorld, TEACHER } from "../test/teacher"
import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// The built server with the scripted teacher, one for each test of a file
// (v3 T003, T004): its own data, on its own port, ended after the test.

const BUILD = join(import.meta.dirname, "..", ".next/standalone")
export const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }

type World = Awaited<ReturnType<typeof teacherWorld>>

export interface StartOptions {
  /** `PLATO_TEST_HOOKS`, which opens the chat's addresses (D45). */
  hooks?: boolean
  /** In place of the scripted teacher. */
  program?: string
  env?: Record<string, string>
  /** Takes what Plato writes. */
  log?: string[]
}

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer()
    s.once("error", fail)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

/** Call once at the top of a spec: it sets up and ends each test's server. */
export function chatServer() {
  let world: World
  let children: ChildProcess[] = []

  test.beforeEach(async () => {
    world = await teacherWorld()
    children = []
  })
  test.afterEach(async () => {
    for (const c of children) c.kill("SIGKILL")
    // A teacher that hangs outlives a server that was killed.
    for (const { pid, hanging } of world.starts()) {
      if (!hanging) continue
      try {
        process.kill(pid, "SIGKILL")
      } catch {} // already ended
    }
    await world.close()
  })

  return {
    get world() {
      return world
    },
    async start({ hooks = true, program, env, log }: StartOptions = {}) {
      const port = await freePort()
      const child = spawn(process.execPath, [join(BUILD, "server.js")], {
        cwd: BUILD,
        stdio: log ? ["ignore", "pipe", "pipe"] : "ignore",
        env: {
          ...process.env,
          NODE_ENV: "production",
          HOME: world.home,
          PORT: String(port),
          HOSTNAME: "127.0.0.1",
          PLATO_DB_PATH: join(world.dataDir, "plato.db"),
          PLATO_BUILT_DIR: join(world.dataDir, "built"),
          PLATO_CREDENTIALS_DIR: join(world.dataDir, "credentials"),
          PLATO_PASSCODE: E2E_PASSCODE,
          PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
          PLATO_TEST_HOOKS: hooks ? "1" : "",
          PLATO_TIME_ZONE: "UTC",
          PLATO_CLAUDE: program ?? world.program,
          PLATO_TEACHER: TEACHER,
          ...env,
        },
      })
      for (const out of [child.stdout, child.stderr])
        out?.on("data", (d) => log?.push(String(d)))
      children.push(child)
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
      return { child, url }
    },
  }
}

export const post = async (url: string, body: object) => {
  const r = await fetch(url, {
    method: "POST",
    headers: AUTH,
    body: JSON.stringify(body),
  })
  return { status: r.status, body: await r.json() }
}

/** A new subject's chat, made as the page makes one. */
export const newChat = async (url: string, id: string) =>
  (await post(`${url}/api/chat`, { id })).body.lessonId as string
