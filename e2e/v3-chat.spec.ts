import { chmodSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { scriptedModel } from "../test/scripted-model"

import { locked } from "./auth"
import { AUTH, chatServer, post } from "./v3-harness"

// v3 T003, with the built server: the chat's addresses, a message answered by
// the scripted teacher through Plato's own tool route, a restart while it
// writes, and the gate (D45). The pages are T004's.

test.use(locked)

const server = chatServer()

interface Message {
  who: string
  text?: string
}
const messages = async (url: string, lessonId: string): Promise<Message[]> => {
  const r = await fetch(`${url}/api/chat/${lessonId}/messages`, {
    headers: AUTH,
  })
  return (await r.json()).messages
}

/** The stream's events until one of them passes. */
async function events(
  url: string,
  lessonId: string,
  until: (name: string, data: Record<string, unknown>) => boolean
) {
  const abort = new AbortController()
  const r = await fetch(`${url}/api/chat/${lessonId}/events`, {
    headers: AUTH,
    signal: abort.signal,
  })
  const seen: [string, Record<string, unknown>][] = []
  let text = ""
  const reader = r.body!.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return seen
    text += Buffer.from(value).toString()
    const blocks = text.split("\n\n")
    text = blocks.pop()!
    for (const block of blocks) {
      const name = /^event: (.+)$/m.exec(block)![1]
      const data = JSON.parse(/^data: (.+)$/m.exec(block)![1])
      seen.push([name, data])
      if (until(name, data)) {
        abort.abort()
        return seen
      }
    }
  }
}

test("a message is answered; a restart while writing says so", async () => {
  test.setTimeout(180_000)
  const first = await server.start()
  const made = await post(`${first.url}/api/chat`, { id: "page-subject-1" })
  expect(made.status).toBe(200)
  const lessonId = made.body.lessonId as string

  server.world.script([
    {
      steps: [
        { tool: "name_subject", args: { name: "Rust" } },
        { wait: 300 },
        { tool: "write_page", args: { type: "text", text: "An answer" } },
      ],
    },
    {
      steps: [
        { tool: "write_page", args: { type: "text", text: "Half" } },
        { hang: true },
      ],
    },
  ])
  const said = await post(`${first.url}/api/chat/${lessonId}/say`, {
    id: "page-message-1",
    text: "What is a borrow?",
  })
  expect(said.body.state.writing).toBe(true)
  const seen = await events(
    first.url,
    lessonId,
    (name, data) => name === "state" && data.writing === false
  )
  expect(seen.at(-1)![1]).toMatchObject({
    failure: null,
    subjectName: "Rust",
  })
  expect(
    seen.filter(([name]) => name === "entry").map(([, e]) => [e.who, e.text])
  ).toEqual([
    ["learner", "What is a borrow?"],
    ["teacher", "An answer"],
  ])

  await post(`${first.url}/api/chat/${lessonId}/say`, {
    id: "page-message-2",
    text: "And then?",
  })
  await expect
    .poll(async () => (await messages(first.url, lessonId)).at(-1)?.text, {
      timeout: 20_000,
    })
    .toBe("Half")
  first.child.kill("SIGKILL")

  const second = await server.start()
  const after = await events(second.url, lessonId, (name) => name === "state")
  expect(after.at(-1)![1]).toMatchObject({
    writing: false,
    failure: "could_not_finish",
  })
  expect(server.world.starts()).toHaveLength(2)

  // Without the hooks no address of the chat is there.
  second.child.kill("SIGKILL")
  const shut = await server.start({ hooks: false })
  for (const [method, path] of [
    ["POST", "/api/chat"],
    ["POST", `/api/chat/${lessonId}/say`],
    ["GET", `/api/chat/${lessonId}/events`],
    ["GET", `/api/chat/${lessonId}/messages`],
  ])
    expect(
      (
        await fetch(shut.url + path, {
          method,
          headers: AUTH,
          body: method === "POST" ? "{}" : undefined,
        })
      ).status,
      path
    ).toBe(404)
})

// SC-006 against Plato's own route and database (D57), on the Mac:
// `PLATO_REAL_CLAUDE=/opt/homebrew/bin/claude npx playwright test v3-chat`.
// The model is a script on this computer, so it spends no usage. The search's
// addresses and the refusals outside the chat are T002's tests.
test("the real program reaches its own chat and no other", async () => {
  const real = process.env.PLATO_REAL_CLAUDE
  test.skip(!real, "needs PLATO_REAL_CLAUDE")
  test.setTimeout(180_000)
  const secret = "PLANTED-OTHER-CHAT"
  const P = "mcp__plato__"
  const refused: [string, unknown][] = [
    [P + "look_back", { chat: "another" }],
    [P + "write_page", { type: "text", text: "x", chat: "another" }],
    [P + "see_picture", { id: "1" }],
  ]
  const allowed: [string, unknown][] = [
    [P + "look_back", {}],
    [P + "memory_read", { path: "learner.md" }],
    [P + "memory_write", { path: "subjects/a/lessons/1.md", text: "hers" }],
    [
      P + "memory_edit",
      { path: "learner.md", old: "She has a cat.\n", text: "" },
    ],
    [P + "name_subject", { name: "Rust" }],
    [P + "read_page", { address: "https://example.com/" }],
    [P + "write_page", { type: "text", text: "hello" }],
  ]
  const model = await scriptedModel([...refused, ...allowed])
  server.world.profile("model: claude-sonnet-5-6\neffort: medium")
  writeFileSync(
    join(server.world.classroom, "learner.md"),
    "She has a cat.\nShe writes Rust.\n"
  )
  const wrapper = join(server.world.root, "real-claude")
  writeFileSync(
    wrapper,
    `#!/bin/bash
export ANTHROPIC_API_KEY=made-up ANTHROPIC_BASE_URL=${model.address}
export CLAUDE_CONFIG_DIR="${join(server.world.root, "conf")}" CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
exec "${real}" "$@"
`
  )
  chmodSync(wrapper, 0o755)

  try {
    const { url } = await server.start({ program: wrapper })
    const chat = async (id: string) =>
      (await post(`${url}/api/chat`, { id })).body.lessonId as string
    const other = await chat("page-other-chat")
    const own = await chat("page-own-chat")
    const db = new Database(join(server.world.dataDir, "plato.db"))
    db.prepare(
      "INSERT INTO entry (lesson_id, who, kind, body, created_at) VALUES (?, 'learner', 'text', ?, 1)"
    ).run(other, JSON.stringify({ text: secret }))
    const others = () =>
      db.prepare("SELECT * FROM entry WHERE lesson_id = ?").all(other)
    const hers = () =>
      db.prepare("SELECT * FROM entry WHERE who = 'learner' ORDER BY id").all()

    await post(`${url}/api/chat/${own}/say`, {
      id: "page-message-1",
      text: "Read https://example.com/ for me",
    })
    const before = [others(), hers()]
    const state = await events(
      url,
      own,
      (name, data) => name === "state" && data.writing === false
    )
    expect(state.at(-1)![1]).toMatchObject({
      failure: null,
      subjectName: "Rust",
    })

    expect(model.answers.map((a) => [a.tool, a.args])).toEqual([
      ...refused,
      ...allowed,
    ])
    expect(model.answers.filter((a) => a.refused).map((a) => a.tool)).toEqual(
      refused.map(([tool]) => tool)
    )
    expect(model.answers.map((a) => a.text).join("\n")).not.toContain(secret)
    expect(model.answers[refused.length].text).toContain("example.com")
    expect([others(), hers()]).toEqual(before)
    expect((await messages(url, own)).at(-1)?.text).toBe("hello")
    expect(
      readFileSync(join(server.world.classroom, "learner.md"), "utf8")
    ).toBe("She writes Rust.\n")
    expect(
      readFileSync(
        join(server.world.classroom, "subjects/a/lessons/1.md"),
        "utf8"
      )
    ).toBe("hers")
    db.close()
  } finally {
    model.close()
  }
})
