import { spawn, type ChildProcess } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

import {
  serveFake,
  type FakeChatGPT,
  type TutorScript,
} from "../lib/chatgpt/fake"
import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// A built Plato of its own, with the scripted tutor behind it, for the v2
// specs that go through the lesson's addresses and its page (v2 T002).

const ROOT = join(import.meta.dirname, "..")
export const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }

export const tutor = (s: TutorScript) => ({ tutor: s })
export const text = (t: string) => ({ type: "text", text: t })
export const question = (t: string) => ({ type: "question", text: t })
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function serveV2(portOffset: number) {
  const PORT = Number(process.env.E2E_PORT ?? 3100) + portOffset
  const BASE = `http://127.0.0.1:${PORT}`
  let folder = ""
  let db = ""
  let child: ChildProcess | null = null
  let out = ""
  let fake: FakeChatGPT
  let closeFake: () => Promise<void>
  let fakeUrl = ""

  test.beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), "plato-v2t002-"))
    db = join(folder, "plato.db")
    out = ""
    const served = await serveFake(0)
    fake = served.fake
    closeFake = served.close
    fakeUrl = served.url
  })
  test.afterEach(async () => {
    child?.kill("SIGKILL")
    child = null
    await closeFake()
    rmSync(folder, { recursive: true, force: true })
  })

  async function start(env: Record<string, string | undefined> = {}) {
    child = spawn("node", [".next/standalone/server.js"], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        PORT: String(PORT),
        HOSTNAME: "127.0.0.1",
        PLATO_DB_PATH: db,
        PLATO_BUILT_DIR: `${db}.built`,
        PLATO_PASSCODE: E2E_PASSCODE,
        PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
        PLATO_TIME_ZONE: "UTC",
        PLATO_TEST_HOOKS: "1",
        // Preparing is only for the specs about it, which set this to "0".
        PLATO_NO_PREPARE: "1",
        PLATO_CHATGPT_FAKE_URL: fakeUrl,
        PLATO_CREDENTIALS_DIR: join(folder, "credentials"),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    })
    child.stdout!.on("data", (d) => (out += d))
    child.stderr!.on("data", (d) => (out += d))
    // One deadline for the whole start, and a limit on each try.
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      const up = await fetch(`${BASE}/unlock`, {
        signal: AbortSignal.timeout(3_000),
      }).then(
        () => true,
        () => false
      )
      if (up) return
      await sleep(300)
    }
    throw new Error(`the server did not start:\n${out}`)
  }

  /** Connects ChatGPT through Settings, in a desktop-sized window even on the phone project. */
  async function connect(page: Page) {
    // No step may stall to the end of the test: each reports in 15 s.
    page.setDefaultTimeout(15_000)
    const size = page.viewportSize()
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${BASE}/settings/connections`)
    // The first visit offers the plan in a dialog; its fade-in can sit over the
    // page's own button for a moment on a slow machine, so it is sent away
    // first, as a learner would.
    const offer = page.getByRole("alertdialog", {
      name: "Learn with your ChatGPT plan",
    })
    await offer.getByRole("button", { name: "Not now" }).click()
    await expect(offer).toBeHidden()
    await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
    await expect(page.getByText("Connected to ChatGPT.")).toBeVisible()
    if (size) await page.setViewportSize(size)
  }

  const post = (path: string, body: unknown = {}) =>
    fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { ...AUTH, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })

  /** One subject with a lesson `l1`; `extra` is merged into the lesson. */
  const lessonSeed = (extra: object = {}, subjectExtra: object = {}) => ({
    reset: true,
    seed: {
      subjects: [
        {
          id: "s1",
          name: "Istio",
          points: [
            { id: "p1", text: "Proxies" },
            { id: "p2", text: "Rules" },
          ],
          ...subjectExtra,
          lessons: [{ id: "l1", number: 1, started: true, ...extra }],
        },
      ],
    },
  })
  const seed = (body: object) => post("/api/test/tutor", body)

  const rows = () => {
    const d = new Database(db, { readonly: true })
    try {
      return Object.fromEntries(
        [
          "subject",
          "point",
          "lesson",
          "turn",
          "entry",
          "settings",
          "tutor_memory",
        ].map((t) => [t, d.prepare(`SELECT * FROM ${t}`).all()])
      ) as Record<string, Record<string, unknown>[]>
    } finally {
      d.close()
    }
  }

  /** Changes rows as another part of Plato would, without waking any page. */
  const write = (sql: string, ...params: unknown[]) => {
    const d = new Database(db)
    try {
      d.prepare(sql).run(...params)
    } finally {
      d.close()
    }
  }

  /**
   * Deletes a subject as step 2 of T001's `deleteSubject` does, one statement
   * with its cascade, and none of the steps after it: no page is woken and no
   * clean-up runs (v2.3 D49).
   */
  const deleteSubjectRow = (subjectId: string) => {
    const d = new Database(db)
    try {
      d.pragma("foreign_keys = ON")
      d.prepare("DELETE FROM subject WHERE id = ?").run(subjectId)
    } finally {
      d.close()
    }
  }

  const toolCalls = (tool: string) =>
    fake
      .requestsTo("/v1/responses")
      .filter(
        (r) =>
          (r.body as { tools?: { name: string }[] } | undefined)?.tools?.[0]
            ?.name === tool
      ).length

  return {
    BASE,
    /** The server's data folder, for a search of its files (v2.3 D49). */
    folder: () => folder,
    start,
    connect,
    post,
    seed,
    lessonSeed,
    rows,
    write,
    deleteSubjectRow,
    fake: () => fake,
    /** The lesson's own calls (the `page` tool); the work after a lesson is `afterCalls`. */
    calls: () => toolCalls("page"),
    afterCalls: () => toolCalls("after"),
    /** The calls of preparing, found by the name of the answer they ask for. */
    prepareCalls: (name: string) =>
      fake
        .requestsTo("/v1/responses")
        .filter((r) => JSON.stringify(r.body).includes(`"name":"${name}"`))
        .length,
    kill: async () => {
      const c = child!
      if (c.exitCode === null && c.signalCode === null) {
        const gone = new Promise<void>((r) => c.once("exit", () => r()))
        c.kill("SIGKILL")
        await Promise.race([
          gone,
          sleep(5_000).then(() => {
            throw new Error(`the server did not stop in 5 s:\n${out}`)
          }),
        ])
      }
      child = null
    },
  }
}
