import { createHash, randomUUID } from "node:crypto"
import { join } from "node:path"

import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { locked } from "./auth"
import { speechDoes, speechEnv, speechGot } from "./speech"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.1 T002: a recording's parts, and its answer, with the built server and
// the scripted speech program. The limits one by one are in lib/speech/.

test.use(locked)
const s = chatServer()

const call = async (url: string, method: string, body?: Buffer) => {
  const r = await fetch(url, {
    method,
    headers: AUTH,
    body: body && new Uint8Array(body),
  })
  return { status: r.status, body: await r.json() }
}

const sound = (n: number, size = 32_000) => Buffer.alloc(size, n)

async function started(log?: string[]) {
  const { url } = await s.start({ env: speechEnv(), log })
  const chat = await newChat(url, randomUUID())
  const voice = `${url}/api/chat/${chat}/voice`
  const recording: string = randomUUID()
  const part = (n: number, body: Buffer, last = false, id = recording) =>
    call(
      `${voice}?recording=${id}&part=${n}${last ? "&last=1" : ""}`,
      "POST",
      body
    )
  return { url, chat, voice, recording, part }
}

test("parts reach the program once and in order, and the last answers with the text", async () => {
  const { chat, voice, part } = await started()
  // The tap that asks counts as the learner being there (D22).
  const db = new Database(join(s.world.dataDir, "plato.db"))
  db.prepare("UPDATE lesson SET last_here_at = 0 WHERE id = ?").run(chat)
  expect(await call(voice, "GET")).toEqual({
    status: 200,
    body: { ready: true },
  })
  expect(
    db
      .prepare("SELECT 1 FROM lesson WHERE id = ? AND last_here_at > 0")
      .get(chat)
  ).toBeTruthy()
  db.close()
  speechDoes(chat, { text: "你好", afterMs: 12_000 })
  expect((await part(0, sound(1))).body).toEqual({ state: "listening" })
  expect((await part(1, sound(2, 256 * 1024))).body).toEqual({
    state: "listening",
  })
  expect((await part(2, sound(3), true)).body).toEqual({
    state: "text",
    text: "你好",
  })
  expect(speechGot(chat)).toMatchObject([
    {
      closed: true,
      bytes: 64_000 + 256 * 1024,
      sha256: createHash("sha256")
        .update(Buffer.concat([sound(1), sound(2, 256 * 1024), sound(3)]))
        .digest("hex"),
    },
  ])
  // It is over: its id is not taken again.
  expect((await part(0, sound(1))).status).toBe(404)
})

test("nothing heard, a failure, a bad part, a part out of order, and giving up", async () => {
  const { chat, voice, recording, part } = await started()
  speechDoes(chat, { text: "" })
  expect((await part(0, sound(1), true, "nothing-heard")).body).toEqual({
    state: "nothing",
  })
  speechDoes(chat, { fail: "hearing" })
  expect((await part(0, sound(1), true, "fails-hearing")).body).toEqual({
    state: "failed",
  })
  speechDoes(chat, { text: "x" })
  expect((await part(0, sound(1, 256 * 1024 + 1))).status).toBe(400)
  expect((await part(0, sound(1))).status).toBe(200)
  // Its program is up, so that there is something to end.
  const up = (id: string) =>
    expect
      .poll(() => speechGot(chat).find((g) => g.recording === id)?.pid)
      .toBeTruthy()
  await up(recording)
  expect(await part(2, sound(1))).toEqual({
    status: 404,
    body: { error: "No such recording" },
  })
  expect((await part(1, sound(1))).status).toBe(404)
  const given = "given-up-one"
  await part(0, sound(1), false, given)
  await up(given)
  expect(await call(`${voice}?recording=${given}`, "DELETE")).toEqual({
    status: 200,
    body: { state: "ended" },
  })
  expect((await part(1, sound(1), false, given)).status).toBe(404)
  // Both programs that were ended are gone.
  await expect
    .poll(() => speechGot(chat).filter((g) => alive(g.pid)).length)
    .toBe(0)
})

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test("neither the words nor the program's error output is in Plato's log", async () => {
  const log: string[] = []
  const { chat, part } = await started(log)
  const db = new Database(join(s.world.dataDir, "plato.db"))
  db.prepare(
    "INSERT INTO entry (lesson_id, who, kind, body, created_at) VALUES (?, 'learner', 'text', ?, ?)"
  ).run(chat, JSON.stringify({ text: "讲讲 `plantedword`" }), Date.now())
  db.close()
  speechDoes(chat, { fail: "hearing" })
  expect((await part(0, sound(1), true)).body).toEqual({ state: "failed" })
  expect(speechGot(chat)[0].words).toBe("plantedword")
  await expect
    .poll(() => log.join(""))
    .toContain("the speech program failed (exit status 1)")
  expect(log.join("")).not.toContain("plantedword")
})

test("a subject deleted while the text is made answers no text", async () => {
  const { url, chat, part } = await started()
  speechDoes(chat, { hang: true })
  const text = part(0, sound(1), true)
  await expect.poll(() => speechGot(chat)[0]?.closed).toBe(true)
  const { pid } = speechGot(chat)[0]
  expect(alive(pid)).toBe(true)
  const db = new Database(join(s.world.dataDir, "plato.db"), {
    readonly: true,
  })
  const { id: subject } = db
    .prepare("SELECT id FROM subject WHERE id <> 'reviews'")
    .get() as {
    id: string
  }
  db.close()
  const gone = await fetch(`${url}/api/subjects/${subject}/delete`, {
    method: "POST",
    headers: AUTH,
  })
  expect(gone.status).toBe(200)
  expect(await text).toEqual({ status: 404, body: { error: "No such chat" } })
  await expect.poll(() => alive(pid)).toBe(false)
})

test("without the passcode every address refuses and no program starts", async () => {
  const { chat, voice } = await started()
  for (const method of ["GET", "POST", "DELETE"]) {
    const r = await fetch(`${voice}?recording=12345678&part=0`, { method })
    expect([method, r.status]).toEqual([method, 401])
  }
  expect(speechGot(chat)).toEqual([])
})

test("each chat's recording gets its own words, and a killed Plato leaves no program", async () => {
  const { child, url } = await s.start({ env: speechEnv() })
  const chats: string[] = []
  for (const name of ["Vec", "nginx"]) {
    const chat = await newChat(url, randomUUID())
    const db = new Database(join(s.world.dataDir, "plato.db"))
    db.prepare(
      "INSERT INTO entry (lesson_id, who, kind, body, created_at) VALUES (?, 'learner', 'text', ?, ?)"
    ).run(chat, JSON.stringify({ text: `讲讲 \`${name}\`` }), Date.now())
    db.close()
    chats.push(chat)
    const r = await call(
      `${url}/api/chat/${chat}/voice?recording=own-words-${name}&part=0`,
      "POST",
      sound(1)
    )
    expect(r.body).toEqual({ state: "listening" })
  }
  await expect
    .poll(() => chats.map((c) => speechGot(c)[0]?.words))
    .toEqual(["Vec", "nginx"])
  const pids = chats.map((c) => speechGot(c)[0].pid)
  expect(pids.map(alive)).toEqual([true, true])
  child.kill("SIGKILL")
  await expect.poll(() => pids.map(alive)).toEqual([false, false])
})
