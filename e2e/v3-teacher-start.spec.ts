import { spawn, type ChildProcess } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// v3 T001 D14, with the built server: a start ends the teacher's program a
// killed Plato left, and only once it holds the database's lock.

const BUILD = join(import.meta.dirname, "..", ".next/standalone")

let dir: string
let children: ChildProcess[]

test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "plato-e2e-teacher-")))
  children = []
})
test.afterEach(() => {
  for (const c of children) c.kill("SIGKILL")
  rmSync(dir, { recursive: true, force: true })
})

const gone = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null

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

/** Something that runs on, under the program's path, with its arguments. */
function leftProgram(program: string): ChildProcess {
  const turn = join(dir, "teacher", "left")
  mkdirSync(turn, { recursive: true })
  writeFileSync(join(turn, "prompt.md"), "p")
  const child = spawn(
    program,
    ["--system-prompt-file", join(turn, "prompt.md")],
    { stdio: "ignore" }
  )
  children.push(child)
  return child
}

async function start(program: string) {
  const port = await freePort()
  const child = spawn(process.execPath, [join(BUILD, "server.js")], {
    cwd: BUILD,
    stdio: "ignore",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      PLATO_DB_PATH: join(dir, "plato.db"),
      PLATO_BUILT_DIR: join(dir, "built"),
      PLATO_CREDENTIALS_DIR: join(dir, "credentials"),
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TEST_HOOKS: "1",
      PLATO_TIME_ZONE: "UTC",
      PLATO_CLAUDE: program,
    },
  })
  children.push(child)
  return { child, url: `http://127.0.0.1:${port}/unlock` }
}

const up = (url: string) =>
  expect
    .poll(
      () =>
        fetch(url).then(
          (r) => r.status,
          () => 0
        ),
      {
        timeout: 60_000,
      }
    )
    .toBe(200)

test("a start ends a left program; a second Plato does not", async () => {
  test.setTimeout(180_000)
  const program = join(dir, "claude")
  writeFileSync(
    program,
    `#!/bin/bash\nexec -a "$0" "${process.execPath}" -e "setInterval(() => {}, 1000)" -- "$@"\n`
  )
  chmodSync(program, 0o755)

  const left = leftProgram(program)
  const first = await start(program)
  await up(first.url)
  await expect.poll(() => gone(left)).toBe(true)
  expect(existsSync(join(dir, "teacher"))).toBe(false)

  // The running Plato's teacher: a second start on the same data is refused
  // by the lock before it looks.
  const running = leftProgram(program)
  const second = await start(program)
  await expect.poll(() => gone(second.child), { timeout: 60_000 }).toBe(true)
  expect(gone(running)).toBe(false)
  expect(existsSync(join(dir, "teacher", "left", "prompt.md"))).toBe(true)
})
