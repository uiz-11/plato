import { execFileSync } from "node:child_process"
import {
  chmodSync,
  cpSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { jpeg, picture, png, small } from "../test/pictures"
import { scriptedModel } from "../test/scripted-model"
import type { Start } from "../test/teacher"
import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// v3 T006, the server's half, with the built server (D93, D94): a message with
// pictures as the page will send it, what the teacher is given, and deleting.
// The limits one by one are in lib/teacher/pictures.test.ts.

test.use(locked)
const s = chatServer()

const say = async (
  url: string,
  chat: string,
  id: string,
  text: string,
  pictures: Buffer[],
  smalls = pictures.map(() => small("SMALL"))
) => {
  const body = new FormData()
  body.append("id", id)
  body.append("text", text)
  for (const p of pictures)
    body.append("picture", new Blob([new Uint8Array(p)]))
  for (const p of smalls) body.append("small", new Blob([new Uint8Array(p)]))
  const r = await fetch(`${url}/api/chat/${chat}/say`, {
    method: "POST",
    headers: AUTH,
    body,
  })
  return { status: r.status, body: await r.json() }
}

/** The chat's last call, once it has ended. */
async function idle(chat: string) {
  const db = new Database(join(s.world.dataDir, "plato.db"), { readonly: true })
  const last = () =>
    db
      .prepare(
        "SELECT id, state, failure FROM turn WHERE lesson_id = ? ORDER BY seq DESC"
      )
      .get(chat) as { id: string; state: string; failure: string | null }
  try {
    await expect
      .poll(() => last().state, { timeout: 30_000 })
      .not.toBe("running")
    return last()
  } finally {
    db.close()
  }
}

const fieldsOf = (start: Start) =>
  JSON.parse(
    start.message.message.content[0].text!.split("\n").slice(1).join("\n")
  )
/** What a start was given after the fields: words, or a picture's bytes. */
const givenTo = (start: Start) =>
  start.message.message.content
    .slice(1)
    .map((b) =>
      b.type === "text"
        ? b.text!
        : Buffer.from(
            (b as unknown as { source: { data: string } }).source.data,
            "base64"
          )
    )
const lines = (ids: string[], pictures: Buffer[]) =>
  ids.flatMap((id, i) => [`Picture ${id}:`, pictures[i]])

const FAILS = { steps: [{ error: "server_error" }] }
const answers = (text: string) => ({
  steps: [{ tool: "write_page", args: { type: "text", text } }],
})

test("the teacher is given a message's pictures, the unanswered ones too, and the same after Try again", async () => {
  test.setTimeout(120_000)
  const open = await s.start()
  const { url } = open
  const chat = await newChat(url, "page-subject-1")
  const four = ["A", "B", "C", "D"].map((m) => picture(m, 1_048_576))
  const alone = [jpeg(800, 600, { mark: "E" })]
  s.world.script([FAILS, FAILS, FAILS, answers("done")])

  expect(
    (await say(url, chat, "page-m-1", "Four\nin two lines", four)).status
  ).toBe(200)
  expect((await idle(chat)).failure).not.toBeNull()
  expect((await say(url, chat, "page-m-2", "", alone)).status).toBe(200)
  const failed = await idle(chat)
  expect(failed.failure).not.toBeNull()
  await post(`${url}/api/chat/${chat}/retry`, { callId: failed.id })
  await expect.poll(() => s.world.starts().length).toBe(3)
  await idle(chat)

  const [first, second, again] = s.world.starts()
  const ids = ["1", "2", "3", "4"]
  expect(fieldsOf(first).pictures).toEqual(ids)
  expect(givenTo(first)).toEqual(["Four\nin two lines", ...lines(ids, four)])
  const both = [...lines(["5"], alone), ...lines(ids, four)]
  expect(fieldsOf(second)).toMatchObject({
    pictures: ["5"],
    unanswered: [{ text: "Four\nin two lines", pictures: ids }],
  })
  expect(givenTo(second)).toEqual(both)
  expect(fieldsOf(again).pictures).toEqual(["5"])
  expect(givenTo(again)).toEqual(both)

  // The page: the ids and sizes in a part, and each picture's own address.
  const part = await fetch(`${url}/api/chat/${chat}/messages`, {
    headers: AUTH,
  })
  const { messages } = await part.json()
  expect(messages[0].pictures).toEqual(
    [1, 2, 3, 4].map((id) => ({ id, width: 40, height: 30 }))
  )
  expect(messages[1]).toMatchObject({
    text: "",
    pictures: [{ id: 5, width: 800, height: 600 }],
  })
  const at = `${url}/api/chat/${chat}/pictures/5`
  const shown = await fetch(at, { headers: AUTH })
  expect(shown.headers.get("content-type")).toBe("image/jpeg")
  expect(shown.headers.get("cache-control")).toBe("no-store")
  expect(Buffer.from(await shown.arrayBuffer()).equals(alone[0])).toBe(true)
  const copy = await fetch(`${at}?small`, { headers: AUTH })
  expect(Buffer.from(await copy.arrayBuffer()).includes("SMALL")).toBe(true)
  expect((await fetch(at)).status).toBe(401)

  // Two servers cannot share one database.
  open.child.kill("SIGKILL")
  await new Promise((r) => open.child.once("exit", r))
  const shut = await s.start({ hooks: false })
  expect(
    (await fetch(at.replace(url, shut.url), { headers: AUTH })).status
  ).toBe(404)
})

test("a refused message leaves nothing, and see_picture shows this chat's alone", async () => {
  test.setTimeout(120_000)
  const { url } = await s.start()
  const other = await newChat(url, "page-other-1")
  const chat = await newChat(url, "page-subject-1")
  s.world.script([
    answers("other"),
    {
      steps: ["1", "2", "2x", "02"].map((id) => ({
        tool: "see_picture",
        args: { id },
      })),
    },
  ])
  const hers = picture("OTHER")
  await say(url, other, "page-m-0", "x", [hers])
  await idle(other)

  const refused: [number, Buffer[]][] = [
    [400, [Buffer.from("no picture")]],
    [400, [picture("", 1_048_577)]],
    [400, [png(2001, 5)]],
    [400, Array.from({ length: 5 }, () => picture())],
    [413, Array.from({ length: 4 }, () => picture("", 1_900_000))],
  ]
  const db = new Database(join(s.world.dataDir, "plato.db"), { readonly: true })
  const rows = () =>
    ["entry", "turn", "picture"].map((t) =>
      db.prepare(`SELECT count(*) FROM ${t}`).pluck().get()
    )
  const before = rows()
  for (const [i, [status, pictures]] of refused.entries())
    expect(
      (await say(url, chat, `page-no-${i}`, "x", pictures)).status,
      String(i)
    ).toBe(status)
  expect(rows()).toEqual(before)
  expect(s.world.starts()).toHaveLength(1)
  db.close()

  const own = picture("OWN")
  await say(url, chat, "page-m-1", "x", [own])
  await idle(chat)
  const seen = s.world.starts()[1].answers.map(
    (a) =>
      a.body!.result as unknown as {
        isError?: boolean
        content: { type: string; data?: string }[]
      }
  )
  expect(seen.map((r) => !!r.isError)).toEqual([true, false, true, true])
  expect(JSON.stringify(seen[0])).not.toContain(hers.toString("base64"))
  expect(seen[1].content).toEqual([
    { type: "image", mimeType: "image/png", data: own.toString("base64") },
  ])
})

/** Plato's files that hold `value`, the backups in their own list. */
function holding(root: string, value: string) {
  const found = { files: [] as string[], backups: [] as string[] }
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const path = join(root, name)
    if (statSync(path).isDirectory()) continue
    if (readFileSync(path).includes(value))
      found[name.startsWith("backups/") ? "backups" : "files"].push(name)
  }
  return found
}

test("a deleted subject's pictures are in the backup alone, and come back from it (SC-007)", async () => {
  test.setTimeout(180_000)
  const first = await s.start()
  const { url } = first
  const { dataDir } = s.world
  s.world.script([answers("one"), answers("two")])
  const gone = await newChat(url, "page-gone-1")
  const kept = await newChat(url, "page-kept-1")
  // The same values in both; each picture has some of its own.
  const values = ["PLANTED-PICTURE", "PLANTED-SMALL"]
  for (const [chat, own] of [
    [gone, "GONE"],
    [kept, "KEPT"],
  ]) {
    await say(
      url,
      chat,
      `page-m-${own}`,
      "",
      [picture(`${values[0]} ${own}-PICTURE`, 300_000)],
      [jpeg(660, 640, { mark: `${values[1]} ${own}-SMALL`, bytes: 60_000 })]
    )
    await idle(chat)
  }
  const backup = join(dataDir, "backups", "plato-by-hand")
  execFileSync(process.execPath, ["scripts/db-backup.ts", backup], {
    env: { ...process.env, PLATO_DB_PATH: join(dataDir, "plato.db") },
  })

  const db = new Database(join(dataDir, "plato.db"), { readonly: true })
  const subjectOf = (chat: string) =>
    db
      .prepare("SELECT subject_id FROM lesson WHERE id = ?")
      .pluck()
      .get(chat) as string
  const subject = subjectOf(gone)
  db.close()
  for (const v of ["GONE-PICTURE", "GONE-SMALL"])
    expect(holding(dataDir, v).files.length, v).toBeGreaterThan(0)
  expect((await post(`${url}/api/subjects/${subject}/delete`, {})).status).toBe(
    200
  )

  await expect
    .poll(() =>
      ["GONE-PICTURE", "GONE-SMALL"].flatMap((v) => holding(dataDir, v).files)
    )
    .toEqual([])
  for (const v of ["GONE-PICTURE", "GONE-SMALL"])
    expect(holding(dataDir, v).backups, v).toContain(
      "backups/plato-by-hand/plato.db"
    )
  for (const v of [...values, "KEPT-PICTURE", "KEPT-SMALL"])
    expect(holding(dataDir, v).files, v).toContain("plato.db")
  expect(
    (await fetch(`${url}/api/chat/${gone}/pictures/1`, { headers: AUTH }))
      .status
  ).toBe(404)

  // Restored as the README says: Plato stopped, the backup in its place.
  first.child.kill("SIGKILL")
  await new Promise((r) => first.child.once("exit", r))
  for (const end of ["", "-wal", "-shm"])
    rmSync(join(dataDir, `plato.db${end}`), { force: true })
  cpSync(join(backup, "plato.db"), join(dataDir, "plato.db"))
  const second = await s.start()
  const back = await fetch(`${second.url}/api/chat/${gone}/pictures/1`, {
    headers: AUTH,
  })
  expect(back.status).toBe(200)
  expect(Buffer.from(await back.arrayBuffer()).includes("GONE-PICTURE")).toBe(
    true
  )
})

// `PLATO_REAL_CLAUDE=/opt/homebrew/bin/claude npx playwright test v3-pictures-server`,
// on the Mac. The model is a script on this computer, so it spends no usage.
test("the real program is given a picture of 1 MB by see_picture", async () => {
  const real = process.env.PLATO_REAL_CLAUDE
  test.skip(!real, "needs PLATO_REAL_CLAUDE")
  test.setTimeout(120_000)
  const model = await scriptedModel([["mcp__plato__see_picture", { id: "1" }]])
  s.world.profile("model: claude-sonnet-5-6\neffort: medium")
  const wrapper = join(s.world.root, "real-claude")
  writeFileSync(
    wrapper,
    `#!/bin/bash
export ANTHROPIC_API_KEY=made-up ANTHROPIC_BASE_URL=${model.address}
export CLAUDE_CONFIG_DIR="${join(s.world.root, "conf")}" CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
exec "${real}" "$@"
`
  )
  chmodSync(wrapper, 0o755)
  // One that a program can draw: `sips` makes it from noise.
  const ppm = join(s.world.root, "noise.ppm")
  const jpg = join(s.world.root, "noise.jpg")
  const noise = Buffer.alloc(2000 * 1400 * 3).map(() => Math.random() * 256)
  writeFileSync(ppm, Buffer.concat([Buffer.from("P6 2000 1400 255\n"), noise]))
  execFileSync("sips", [
    ...["-s", "format", "jpeg", "-s", "formatOptions", "30"],
    ...[ppm, "--out", jpg],
  ])
  const big = readFileSync(jpg)
  expect(big.length).toBeGreaterThan(950_000)
  try {
    const { url } = await s.start({ program: wrapper })
    const chat = await newChat(url, "page-subject-1")
    expect((await say(url, chat, "page-m-1", "Look", [big])).status).toBe(200)
    await idle(chat)
    expect(model.answers.map((a) => [a.tool, a.refused])).toEqual([
      ["mcp__plato__see_picture", false],
    ])
    const [got] = model.answers[0].content as {
      type: string
      source: { data: string }
    }[]
    expect(got.type).toBe("image")
    const bytes = Buffer.from(got.source.data, "base64").length
    expect(bytes).toBeGreaterThan(100_000)
    console.info("see_picture gave the model, in bytes:", bytes)
  } finally {
    model.close()
  }
})
