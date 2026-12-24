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

// v2 T001 through the built server's addresses: a turn of the scripted tutor,
// the event stream, a killed server, and the test hooks that are off unless
// PLATO_TEST_HOOKS is 1 (plan: A turn, Failures; decisions D1, D8, D11–D13).

const ROOT = join(import.meta.dirname, "..")
const PORT = Number(process.env.E2E_PORT ?? 3100) + 6
const BASE = `http://127.0.0.1:${PORT}`
const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }

test.skip(({ isMobile }) => isMobile, "no phone view")
test.setTimeout(180_000)

let folder: string
let db: string
let child: ChildProcess | null = null
let out = ""
let fake: FakeChatGPT
let closeFake: () => Promise<void>
let fakeUrl: string

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "plato-v2t001-"))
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function start(
  env: Record<string, string | undefined> = {},
  startMs = 60_000
) {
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
      PLATO_CHATGPT_FAKE_URL: fakeUrl,
      PLATO_CREDENTIALS_DIR: join(folder, "credentials"),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout!.on("data", (d) => (out += d))
  child.stderr!.on("data", (d) => (out += d))
  // One deadline for the whole start, whatever each try does.
  const deadline = Date.now() + startMs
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

async function kill() {
  const c = child!
  // A server that already died has sent its `exit`, which would never come
  // again; and a kill that is not answered says what the server printed.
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
}

async function connect(page: Page) {
  // No click or wait may stall to the end of the test: each step reports in 15 s.
  page.setDefaultTimeout(15_000)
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
}

const post = (path: string, body: unknown = {}) =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { ...AUTH, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })

const seed = (body: object) => post("/api/test/tutor", body)
const lessonSeed = (extra: object = {}) => ({
  reset: true,
  seed: {
    subjects: [
      {
        id: "s1",
        name: "Istio",
        points: [{ id: "p1", text: "Proxies" }],
        lessons: [{ id: "l1", number: 1, started: true, ...extra }],
      },
    ],
  },
})

interface Sse {
  event: string
  id: string | null
  data: Record<string, unknown>
  /** When this side read it. */
  at: number
}

/** Reads the lesson's stream until `done(events)`, then closes it. */
async function readStream(
  query: string,
  headers: Record<string, string>,
  done: (events: Sse[]) => boolean,
  ms = 10_000
): Promise<Sse[]> {
  const controller = new AbortController()
  // The limit covers the wait for the answer's head too, and a stall says
  // what it was waiting for, in `ms`, not at the end of the test.
  const timer = setTimeout(() => controller.abort(), ms)
  const events: Sse[] = []
  try {
    const res = await fetch(`${BASE}/api/lessons/l1/events${query}`, {
      headers: { ...AUTH, ...headers },
      signal: controller.signal,
    })
    expect(res.status).toBe(200)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buf = ""
    while (!done(events)) {
      const { value, done: end } = await reader.read()
      if (end) break
      buf += decoder.decode(value, { stream: true })
      let at: number
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, at)
        buf = buf.slice(at + 2)
        const e: Sse = { event: "message", id: null, data: {}, at: Date.now() }
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) e.event = line.slice(7)
          else if (line.startsWith("id: ")) e.id = line.slice(4)
          else if (line.startsWith("data: ")) e.data = JSON.parse(line.slice(6))
        }
        events.push(e)
      }
    }
  } catch (e) {
    if (controller.signal.aborted)
      throw new Error(
        `the stream ${query || "(no query)"} was not done in ${ms} ms; it had sent: ${events.map((x) => x.event).join(", ") || "nothing"}`
      )
    throw e
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
  return events
}

const tutor = (s: TutorScript) => ({ tutor: s })
const text = (t: string) => ({ type: "text", text: t })
const question = (t: string) => ({ type: "question", text: t })
const calls = () => fake.requestsTo("/v1/responses").length
const rows = () => {
  const d = new Database(db, { readonly: true })
  try {
    return Object.fromEntries(
      ["subject", "point", "lesson", "turn", "entry", "settings"].map((t) => [
        t,
        d.prepare(`SELECT * FROM ${t}`).all(),
      ])
    )
  } finally {
    d.close()
  }
}

test("a turn through the addresses, and a stream that resumes from the last id", async ({
  page,
}) => {
  await start()
  await connect(page)
  expect((await seed(lessonSeed())).status).toBe(200)
  fake.respondWith(
    tutor({
      pieces: [text("one"), text("two"), question("three?")],
      holdMs: 100,
    })
  )
  const said = await post("/api/lessons/l1/say", {
    id: "m-0000001",
    text: "hello",
  })
  expect(said.status).toBe(200)
  const first = await readStream(
    "",
    {},
    (e) =>
      e.filter((x) => x.event === "entry").length >= 4 &&
      e.some((x) => x.event === "state" && x.data.writing === false)
  )
  const entries = first.filter((e) => e.event === "entry")
  expect(
    entries.map((e) => [e.data.who, e.data.text, e.data.clientId])
  ).toEqual([
    ["learner", "hello", "m-0000001"],
    ["tutor", "one", null],
    ["tutor", "two", null],
    ["tutor", "three?", null],
  ])
  // An entry's id is its SSE id, and ids only grow.
  const ids = entries.map((e) => Number(e.id))
  expect(entries.map((e) => e.data.id)).toEqual(ids)
  expect(ids).toEqual([...ids].sort((a, b) => a - b))
  expect(first[0].event).toBe("entry")
  expect(first.at(-1)).toMatchObject({
    event: "state",
    data: { writing: false, failure: null },
  })

  // Reconnecting after entry 2: only what follows, once each. The header
  // wins over `after`, so a browser's reconnect does not repeat 6-9 (D1).
  const resumed = await readStream(
    "?after=0",
    { "last-event-id": String(ids[1]) },
    (e) => e.some((x) => x.event === "state")
  )
  expect(
    resumed.filter((e) => e.event === "entry").map((e) => Number(e.id))
  ).toEqual(ids.slice(2))
  const byQuery = await readStream(`?after=${ids[2]}`, {}, (e) =>
    e.some((x) => x.event === "state")
  )
  expect(
    byQuery.filter((e) => e.event === "entry").map((e) => Number(e.id))
  ).toEqual(ids.slice(3))
  // A number above the last id sends nothing now.
  const past = await readStream("?after=999999", {}, (e) =>
    e.some((x) => x.event === "state")
  )
  expect(past.filter((e) => e.event === "entry")).toEqual([])
  // Bad values answer 400.
  for (const bad of ["-1", "x", "1.5", "99999999999999999999"])
    expect(
      (
        await fetch(`${BASE}/api/lessons/l1/events?after=${bad}`, {
          headers: AUTH,
        })
      ).status
    ).toBe(400)
  // A lesson that is not there answers one `deleted` and ends, not 404, which
  // an EventSource would reopen forever (v2.3 D41).
  const none = await fetch(`${BASE}/api/lessons/nope/events`, {
    headers: AUTH,
    signal: AbortSignal.timeout(10_000),
  })
  expect(none.status).toBe(200)
  expect(await none.text()).toBe("event: deleted\ndata: {}\n\n")
  // The stream needs the passcode.
  expect((await fetch(`${BASE}/api/lessons/l1/events`)).status).toBe(401)
  expect(calls()).toBe(1)
})

test("a piece reaches the stream while the tutor writes, and Stop ends the call and keeps what was written", async ({
  page,
}) => {
  await start()
  await connect(page)
  await seed(lessonSeed())
  // Each piece takes 2 x 500 ms, so the second is 1 s behind the first.
  fake.respondWith(
    tutor({
      pieces: [text("first"), text("second"), question("third?")],
      holdMs: 500,
    })
  )
  await post("/api/lessons/l1/say", { id: "m-0000001", text: "hello" })
  const seen = await readStream(
    "",
    {},
    (e) => e.filter((x) => x.event === "entry").length >= 3
  )
  const first = seen.findIndex((e) => e.data.text === "first")
  const second = seen.findIndex((e) => e.data.text === "second")
  expect(first).toBeGreaterThan(0)
  // The first piece came while the tutor was writing, and well before the next.
  const before = seen.slice(0, first).filter((e) => e.event === "state")
  expect(before.at(-1)?.data.writing).toBe(true)
  expect(seen[second].at - seen[first].at).toBeGreaterThan(700)

  // Stop, named by its call, as the third piece is being written.
  const callId = seen.filter((e) => e.event === "state").at(-1)!.data.callId
  expect(typeof callId).toBe("string")
  const stopped = await post("/api/lessons/l1/stop", { callId })
  expect(stopped.status).toBe(200)
  // SC-002: Stop ends the writing within 1 s, counted from the answer to the
  // press; the poll gives up at 1 s and looks every 25 ms.
  await expect
    .poll(async () => (rows().turn as { state: string }[])[0].state, {
      timeout: 1_000,
      intervals: [25],
    })
    .toBe("stopped")
  await sleep(1_500)
  expect(
    (rows().entry as { who: string; body: string }[]).map(
      (e) => JSON.parse(e.body).text
    )
  ).toEqual(["hello", "first", "second"])
  // The answer after Stop: the box is free, and a message makes a call.
  fake.respondWith(tutor({ pieces: [question("next?")] }))
  const again = await post("/api/lessons/l1/say", {
    id: "m-0000002",
    text: "go on",
  })
  expect(again.status).toBe(200)
  await expect.poll(calls, { timeout: 10_000 }).toBe(2)
  await expect
    .poll(async () => (rows().entry as unknown[]).length, { timeout: 10_000 })
    .toBe(5)
})

test("a killed server starts again with the finished pieces, calls nothing by itself, and goes on after Try again", async ({
  page,
}) => {
  await start()
  await connect(page)
  await seed(lessonSeed())
  fake.respondWith(
    tutor({ pieces: [text("kept"), text("cut off")], holdMs: 1500 })
  )
  await post("/api/lessons/l1/say", { id: "m-0000001", text: "teach me" })
  await expect
    .poll(async () => (rows().entry as unknown[]).length, { timeout: 10_000 })
    .toBe(2)
  // The record is the fake's, outside Plato: one call before the kill.
  expect(calls()).toBe(1)
  await kill()
  await start()
  // After the restart: the call is failed, the fake's record is still one.
  await expect
    .poll(async () => ((rows().turn as { state: string }[])[0] ?? {}).state, {
      timeout: 10_000,
    })
    .toBe("failed")
  await sleep(2500)
  expect(calls()).toBe(1)
  const state = await readStream("", {}, (e) =>
    e.some((x) => x.event === "state")
  )
  expect(
    state.filter((e) => e.event === "entry").map((e) => e.data.text)
  ).toEqual(["teach me", "kept"])
  const s = state.find((e) => e.event === "state")!.data
  expect(s).toMatchObject({ writing: false, failure: "could_not_finish" })
  fake.respondWith(tutor({ pieces: [question("back?")] }))
  const r = await post("/api/lessons/l1/retry", { callId: s.callId })
  expect(r.status).toBe(200)
  await expect.poll(calls, { timeout: 10_000 }).toBe(2)
  await expect
    .poll(async () => (rows().entry as unknown[]).length, { timeout: 10_000 })
    .toBe(3)
})

for (const [name, code, failure] of [
  ["the limit", "subscription_sharing_usage_limit_exceeded", "usage_limit"],
  ["ChatGPT refusing", "subscription_sharing_user_not_eligible", "cannot_use"],
  ["another failure", "something_else", "could_not_finish"],
] as const)
  test(`${name} in a lesson is reported as ${failure}, through the built server`, async ({
    page,
  }) => {
    await start()
    await connect(page)
    await seed(lessonSeed())
    fake.respondWith(
      tutor({
        pieces: [text("kept"), text("lost")],
        failAfter: { pieces: 1, code },
      })
    )
    await post("/api/lessons/l1/say", { id: "m-0000001", text: "teach me" })
    await expect
      .poll(
        async () =>
          ((rows().lesson as { failure: string | null }[])[0] ?? {}).failure,
        { timeout: 10_000 }
      )
      .toBe(failure)
    const state = await readStream("", {}, (e) =>
      e.some((x) => x.event === "state")
    )
    expect(state.find((e) => e.event === "state")!.data).toMatchObject({
      writing: false,
      failure,
    })
  })

test("the helpers do not wait for ever: a server that died by itself, a fake with an open request, a server that never answers", async () => {
  // A server that died by itself has sent its `exit` already.
  await start()
  const died = child!
  const exited = new Promise((r) => died.once("exit", r))
  died.kill("SIGKILL")
  await exited
  const t0 = Date.now()
  await kill()
  expect(Date.now() - t0).toBeLessThan(1_000)
  expect(child).toBeNull()

  // `close` of the fake cuts a request that is still being sent.
  const { connect: net } = await import("node:net")
  const socket = net(Number(new URL(fakeUrl).port), "127.0.0.1")
  await new Promise((r) => socket.once("connect", r))
  socket.write(
    "POST /v1/responses HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n"
  )
  await sleep(100)
  const t1 = Date.now()
  await closeFake()
  expect(Date.now() - t1).toBeLessThan(2_000)
  socket.destroy()
  const served = await serveFake(0)
  closeFake = served.close
  fake = served.fake
  fakeUrl = served.url

  // A server that accepts and never answers: `start` ends at its deadline
  // and says what the server printed.
  const { createServer } = await import("node:net")
  const held: { destroy: () => void }[] = []
  const mute = createServer((c) => {
    held.push(c)
    c.on("error", () => {})
  })
  await new Promise<void>((r) => mute.listen(PORT, "127.0.0.1", r))
  const t2 = Date.now()
  await expect(start({}, 4_000)).rejects.toThrow(/did not start/)
  expect(Date.now() - t2).toBeLessThan(10_000)
  for (const c of held) c.destroy()
  await new Promise((r) => mute.close(r))
})

test("after ChatGPT refused once, the next message is refused by the connection itself and is cannot_use too", async ({
  page,
}) => {
  // The first call fails inside the provider (a ProviderError). The second
  // never reaches it: the connection's own check throws its own
  // ConnectionUnavailable, a class the lesson's bundle holds another copy of.
  await start()
  await connect(page)
  await seed(lessonSeed())
  fake.respondWith(
    tutor({
      pieces: [text("kept"), text("lost")],
      failAfter: {
        pieces: 1,
        code: "subscription_sharing_user_not_eligible",
      },
    })
  )
  const failure = async () =>
    ((rows().lesson as { failure: string | null }[])[0] ?? {}).failure
  await post("/api/lessons/l1/say", { id: "m-0000001", text: "one" })
  await expect.poll(failure, { timeout: 10_000 }).toBe("cannot_use")
  expect(calls()).toBe(1)
  type Turn = { state: string; failure: string | null }
  const turns = () => rows().turn as Turn[]
  await post("/api/lessons/l1/say", { id: "m-0000002", text: "two" })
  // The second turn ends on its own, and its own row says why.
  await expect.poll(() => turns()[1]?.state, { timeout: 10_000 }).toBe("failed")
  expect(turns()[1]).toMatchObject({ failure: "cannot_use" })
  expect(await failure()).toBe("cannot_use")
  const state = await readStream("", {}, (e) =>
    e.some((x) => x.event === "state")
  )
  expect(state.find((e) => e.event === "state")!.data).toMatchObject({
    writing: false,
    failure: "cannot_use",
  })
  expect(calls()).toBe(1)
})

test("Check again says what ChatGPT answered, through the built server", async ({
  page,
}) => {
  // The action's bundle holds its own copy of the connection's error classes.
  await start()
  await connect(page)
  await seed(lessonSeed())
  const account = fake.accounts.get("user-learner")!
  account.notEligible = true
  await post("/api/lessons/l1/say", { id: "m-0000001", text: "teach me" })
  await expect
    .poll(() => (rows().lesson as { failure: string | null }[])[0]?.failure, {
      timeout: 10_000,
    })
    .toBe("cannot_use")
  await page.goto(`${BASE}/settings/connections`)
  await page.getByRole("button", { name: "Got it" }).click()
  const check = page.getByRole("button", { name: "Check again" })
  await check.click()
  await expect(
    page.getByText("ChatGPT still refuses plan usage for this account.")
  ).toBeVisible()

  account.notEligible = false
  account.usageLimited = true
  const before = calls()
  await check.click()
  await expect.poll(calls, { timeout: 10_000 }).toBe(before + 1)
  await expect(
    page.getByText(/You’ve reached a usage limit/).first()
  ).toBeVisible()
  await expect(page.getByText("Couldn’t reach ChatGPT")).toHaveCount(0)
})

test("a message sent twice with one id is on the page once", async ({
  page,
}) => {
  await start()
  await connect(page)
  await seed(lessonSeed())
  fake.respondWith(tutor({ pieces: [question("q?")], holdMs: 200 }))
  const a = await post("/api/lessons/l1/say", { id: "m-0000001", text: "hi" })
  const b = await post("/api/lessons/l1/say", { id: "m-0000001", text: "hi" })
  expect(a.status).toBe(200)
  expect(b.status).toBe(200)
  expect(((await b.json()) as { duplicate?: boolean }).duplicate).toBe(true)
  const other = await post("/api/lessons/l1/say", {
    id: "m-0000002",
    text: "busy",
  })
  expect(other.status).toBe(409)
  await expect.poll(calls).toBe(1)
  await sleep(1500)
  expect(
    (rows().entry as { who: string }[]).filter((e) => e.who === "learner")
  ).toHaveLength(1)
  expect(calls()).toBe(1)
})

const hooks: [string, () => Promise<Response>][] = [
  ["tutor (read)", () => fetch(`${BASE}/api/test/tutor`, { headers: AUTH })],
  [
    "tutor (seed)",
    () => seed(lessonSeed({ turns: [{ id: "t-dead", state: "running" }] })),
  ],
  ["worker", () => post("/api/test/worker")],
  ["clock (ms)", () => post("/api/test/clock", { ms: 1000 })],
  ["clock (freeze)", () => post("/api/test/clock", { freeze: 1_000_000 })],
]

for (const value of [undefined, "0", "1"])
  test(`test hooks with PLATO_TEST_HOOKS ${value === undefined ? "unset" : value}`, async () => {
    // The fake provider's address is itself refused without the hooks.
    await start({
      PLATO_TEST_HOOKS: value,
      ...(value === "1" ? {} : { PLATO_CHATGPT_FAKE_URL: undefined }),
    })
    const before = JSON.stringify(rows())
    const statuses: number[] = []
    for (const [, call] of hooks) statuses.push((await call()).status)
    if (value === "1") {
      expect(statuses).toEqual([200, 200, 200, 200, 200])
      // The worker's look did its work: the dead call is failed.
      expect(
        (rows().turn as { id: string; state: string }[]).map((t) => [
          t.id,
          t.state,
        ])
      ).toEqual([["t-dead", "failed"]])
      expect(JSON.stringify(rows())).not.toBe(before)
      // The clock stands still, and runs again.
      const a = (
        (await (await post("/api/test/clock", { freeze: 5_000 })).json()) as {
          now: number
        }
      ).now
      await sleep(30)
      const b = (
        (await (await post("/api/test/clock", { freeze: 5_000 })).json()) as {
          now: number
        }
      ).now
      expect([a, b]).toEqual([5_000, 5_000])
      const run = (await (
        await post("/api/test/clock", { freeze: null })
      ).json()) as { now: number }
      expect(run.now).toBeGreaterThan(5_000)
      // The body is checked, and a refusal changes nothing.
      for (const body of [
        { ms: 1, freeze: 2 },
        {},
        { ms: 1.5 },
        { ms: 1e300 },
        { freeze: "x" },
        { freeze: 1.5 },
        { ms: 1, days: 1 },
        [],
      ]) {
        const res = await post("/api/test/clock", body)
        expect(res.status, JSON.stringify(body)).toBe(400)
      }
      // The largest offset is ten years; one more either way is refused.
      const MAX_MS = 3650 * 24 * 60 * 60 * 1000
      for (const ms of [MAX_MS + 1, -MAX_MS - 1])
        expect((await post("/api/test/clock", { ms })).status, String(ms)).toBe(
          400
        )
      for (const ms of [MAX_MS, -MAX_MS, 0])
        expect((await post("/api/test/clock", { ms })).status, String(ms)).toBe(
          200
        )
      expect(
        (
          (await (
            await fetch(`${BASE}/api/test/clock`, { headers: AUTH })
          ).json()) as { frozenAt: number | null }
        ).frozenAt
      ).toBeNull()
    } else {
      expect(statuses).toEqual([404, 404, 404, 404, 404])
      expect(JSON.stringify(rows())).toBe(before)
    }
  })
