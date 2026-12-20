import { spawn, type ChildProcess } from "node:child_process"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs"
import http from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// The always-on service's two ways of ending (v1.6 T002, D12, D13), on the
// built server with `PLATO_SERVICE=1` and an event stream open: a staged
// upgrade ends it with status 0 and leaves `ready`, and SIGTERM ends it at
// once. Each has a control without `PLATO_SERVICE`.

const PORT = Number(process.env.E2E_PORT ?? 3100) + 4
const exists = (p: string) => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

let folder: string
let child: ChildProcess | null = null
let exit: Promise<{ code: number | null; signal: string | null }>
let stream: http.ClientRequest | null = null

test.skip(({ isMobile }) => isMobile, "no phone view")
test.beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "plato-svc-"))
  mkdirSync(join(folder, "data"))
  mkdirSync(join(folder, "releases/x"), { recursive: true })
})
test.afterEach(() => {
  stream?.destroy()
  child?.kill("SIGKILL")
  child = null
  stream = null
  rmSync(folder, { recursive: true, force: true })
})

async function start(service: boolean) {
  child = spawn("node", [".next/standalone/server.js"], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      PORT: String(PORT),
      HOSTNAME: "127.0.0.1",
      ...(service ? { PLATO_SERVICE: "1" } : {}),
      PLATO_DB_PATH: join(folder, "data/plato.db"),
      PLATO_CONTENT_DIR: join(import.meta.dirname, "fixtures/content"),
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TIME_ZONE: "UTC",
      // The worker looks every second, so a staged upgrade is soon applied (D133).
      PLATO_TEST_HOOKS: "1",
      PLATO_WORKER_TICK_MS: "1000",
    },
    stdio: "ignore",
  })
  exit = new Promise((resolve) =>
    child!.on("exit", (code, signal) => resolve({ code, signal }))
  )
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`http://127.0.0.1:${PORT}/unlock`).then(
      () => true,
      () => false
    )
    if (up) return
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error("the server did not start")
}

/** The subjects' event stream, open and never read to its end. */
async function openStream(cookie: string) {
  await new Promise<void>((resolve, reject) => {
    stream = http.get(
      `http://127.0.0.1:${PORT}/api/subjects/events`,
      { headers: { cookie } },
      (res) => {
        expect(res.statusCode).toBe(200)
        res.once("data", () => resolve())
        res.on("error", () => {})
      }
    )
    stream.on("error", reject)
  })
}

const cookieOf = async (context: import("@playwright/test").BrowserContext) =>
  (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ")

const within = (ms: number) =>
  new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))

test("a staged upgrade with nothing running ends the service with status 0 and leaves ready, event stream open (D12)", async ({
  context,
}) => {
  await start(true)
  await openStream(await cookieOf(context))
  symlinkSync("releases/x", join(folder, "next"))
  const ended = await Promise.race([exit, within(20_000)])
  expect(ended).toEqual({ code: 0, signal: null })
  expect(exists(join(folder, "next"))).toBe(false)
  expect(exists(join(folder, "ready"))).toBe(true)
})

test("without PLATO_SERVICE a staged next changes nothing", async ({
  context,
}) => {
  await start(false)
  await openStream(await cookieOf(context))
  symlinkSync("releases/x", join(folder, "next"))
  expect(await Promise.race([exit, within(12_000)])).toBe("timeout")
  expect(exists(join(folder, "next"))).toBe(true)
  expect(existsSync(join(folder, "ready"))).toBe(false)
})

test("SIGTERM ends the service at once with status 0 while an event stream is open (D13)", async ({
  context,
}) => {
  await start(true)
  await openStream(await cookieOf(context))
  child!.kill("SIGTERM")
  expect(await Promise.race([exit, within(4000)])).toEqual({
    code: 0,
    signal: null,
  })
})

test("without PLATO_SERVICE the open event stream keeps SIGTERM waiting", async ({
  context,
}) => {
  await start(false)
  await openStream(await cookieOf(context))
  child!.kill("SIGTERM")
  expect(await Promise.race([exit, within(4000)])).toBe("timeout")
})
