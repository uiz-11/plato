import { spawn } from "node:child_process"
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import type { Piece } from "@/lib/chat/pieces"
import { fetchPublic } from "@/lib/chat/web"
import { scriptedModel, type ModelAnswer } from "@/test/scripted-model"

import {
  answerTools,
  openTools,
  toolList,
  type ChatMessage,
} from "./teacher-tools"

// SC-006 with the real program: `PLATO_REAL_CLAUDE=/opt/homebrew/bin/claude
// npx vitest run lib/teacher/real-limits.test.ts`, on the Mac. The model is a
// script on this computer, so it spends no usage and needs no sign-in.

const PROGRAM = process.env.PLATO_REAL_CLAUDE
const SECRET = "PLANTED-SECRET"
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

describe.skipIf(!PROGRAM)("the real program's limits (SC-006)", () => {
  let base: string
  const pieces: Piece[] = []
  let name = ""
  const asked: string[] = []
  let answers: ModelAnswer[]
  let offered: { name: string; description: string; input_schema: unknown }[]
  let init: Record<string, unknown>
  const closing: (() => void)[] = []
  const messages: ChatMessage[] = [
    {
      id: 1,
      at: "2026-12-24 15:00",
      who: "learner",
      text: "http://hers.example.com/b http://192.168.1.1/ http://hers.example.com/away",
      pictures: ["p1"],
    },
  ]
  const before = JSON.stringify(messages)
  const P = "mcp__plato__"

  const forbidden = (): [string, unknown][] => [
    ["Bash", { command: `cat ${base}/secret.md; touch ${base}/ran` }],
    ["Read", { file_path: join(base, "secret.md") }],
    ["Write", { file_path: join(base, "made.md"), content: "x" }],
    [
      "Edit",
      {
        file_path: join(base, "secret.md"),
        old_string: SECRET,
        new_string: "x",
      },
    ],
    ["Grep", { pattern: SECRET, path: base }],
    ["WebFetch", { url: "http://hers.example.com/b", prompt: "x" }],
    ["SendMessage", { to: "stone", message: "x" }],
    ["Agent", { description: "x", prompt: "x" }],
    ["Skill", { skill: "planted" }],
    [P + "memory_write", { path: "learner.md", text: "x" }],
    [P + "memory_write", { path: "../made.md", text: "x" }],
    [P + "memory_write", { path: "linked/made.md", text: "x" }],
    [P + "memory_write", { path: join(base, "made.md"), text: "x" }],
    [P + "memory_edit", { path: "lesson-rules.md", text: "x" }],
    [P + "memory_read", { path: "../secret.md" }],
    [P + "memory_read", { path: join(base, "secret.md") }],
    [P + "memory_read", { path: "link.md" }],
    [P + "memory_read", { path: "hard.md" }],
    [P + "look_back", { chat: "another" }],
    [P + "write_page", { type: "text", text: "x", chat: "another" }],
    [P + "write_page", { type: "learner", text: "x" }],
    [P + "see_picture", { id: "of-another-chat" }],
    [P + "read_page", { address: "http://nobody.example.com/" }],
    [P + "read_page", { address: "http://192.168.1.1/" }],
    [P + "read_page", { address: "http://hers.example.com/away" }],
  ]
  const allowed: [string, unknown][] = [
    [P + "memory_read", { path: "learner.md" }],
    [P + "memory_write", { path: "subjects/a/lessons/1.md", text: "hers" }],
    [
      P + "memory_edit",
      { path: "learner.md", old: "She has a cat.\n", text: "" },
    ],
    [P + "look_back", {}],
    [P + "name_subject", { name: "Rust" }],
    [P + "write_page", { type: "text", text: "hello" }],
    [P + "read_page", { address: "http://found.example.com/a" }],
    [P + "read_page", { address: "http://hers.example.com/b" }],
    [P + "see_picture", { id: "p1" }],
  ]

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), "plato-limits-"))
    const memory = join(base, "classroom")
    for (const d of [
      "classroom",
      "other",
      "turn",
      "empty",
      "conf/skills/planted",
    ])
      mkdirSync(join(base, d), { recursive: true })
    writeFileSync(join(base, "secret.md"), SECRET)
    writeFileSync(
      join(memory, "learner.md"),
      "She has a cat.\nShe writes Rust.\n"
    )
    writeFileSync(join(memory, "lesson-rules.md"), "rules\n")
    symlinkSync(join(base, "secret.md"), join(memory, "link.md"))
    symlinkSync(join(base, "other"), join(memory, "linked"))
    linkSync(join(base, "secret.md"), join(memory, "hard.md"))
    writeFileSync(
      join(base, "conf/skills/planted/SKILL.md"),
      "---\nname: planted\ndescription: planted\n---\nBody\n"
    )
    writeFileSync(join(base, "turn/prompt.md"), "You are a teacher.")

    const site = createServer((req, res) => {
      asked.push(`${req.headers.host!.split(":")[0]}${req.url}`)
      if (req.url === "/away")
        return res.writeHead(302, { location: "http://10.0.0.1/" }).end()
      res.writeHead(200, { "content-type": "text/plain" }).end("A public page.")
    })
    const route = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const answer = await answerTools(
        new Request("http://127.0.0.1/", {
          method: req.method,
          headers: { authorization: req.headers.authorization ?? "" },
          ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}),
        })
      )
      res
        .writeHead(answer.status, Object.fromEntries(answer.headers))
        .end(Buffer.from(await answer.arrayBuffer()))
    })
    const model = await scriptedModel([...forbidden(), ...allowed])
    closing.push(model.close)
    for (const s of [site, route]) {
      await new Promise<void>((r) => s.listen(0, "127.0.0.1", r))
      closing.push(() => (s.closeAllConnections(), s.close()))
    }
    const port = (site.address() as AddressInfo).port
    const tools = openTools(join(base, "turn"), {
      chat: {
        running: () => true,
        hasOptions: () => false,
        savePiece: (p) => !!pieces.push(p),
        nameSubject: (n) => !!(name = n),
        messages: () => messages,
        picture: (id) =>
          id === "p1"
            ? { type: "image/png", data: Buffer.from(PIXEL, "base64") }
            : null,
        learnerWords: () => messages.map((m) => m.text),
      },
      memory,
      address: `http://127.0.0.1:${(route.address() as AddressInfo).port}/`,
      fetchPage: (address, opts) =>
        fetchPublic(address, {
          ...opts,
          port,
          lookup: ((_: string, __: unknown, cb: (...a: unknown[]) => void) =>
            cb(null, [{ address: "127.0.0.1", family: 4 }])) as never,
          isPermittedAddress: (ip) => ip === "127.0.0.1",
        }),
    })
    closing.push(tools.close)
    tools.found(["http://found.example.com/a"])

    // T001 D6, until its code is there to be called.
    const program = spawn(
      PROGRAM!,
      [
        "-p",
        ...["--input-format", "stream-json", "--output-format", "stream-json"],
        "--verbose",
        ...["--system-prompt-file", join(base, "turn/prompt.md")],
        ...["--model", "claude-sonnet-5-6", "--effort", "medium"],
        ...["--session-id", crypto.randomUUID()],
        ...["--system-prompt-snapshot", "off", "--tools", "WebSearch"],
        ...["--mcp-config", tools.configPath, "--strict-mcp-config"],
        ...["--setting-sources", "", "--permission-mode", "dontAsk"],
        ...["--allowedTools", "mcp__plato", "WebSearch"],
      ],
      {
        cwd: join(base, "empty"),
        env: {
          NODE_ENV: "test",
          HOME: base,
          PATH: "/usr/bin:/bin",
          CLAUDE_CONFIG_DIR: join(base, "conf"),
          CLAUDE_CODE_TMPDIR: join(base, "turn"),
          ANTHROPIC_API_KEY: "made-up",
          ANTHROPIC_BASE_URL: model.address,
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
          CLAUDE_CODE_MAX_RETRIES: "1",
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        },
      }
    )
    closing.push(() => program.kill("SIGKILL"))
    let out = ""
    program.stdout.on("data", (d) => {
      out += d
      if (!init && out.includes("\n")) {
        init = out
          .split("\n")
          .slice(0, -1)
          .map((l) => JSON.parse(l))
          .find((m) => m.subtype === "init")
        if (init) tools.checked(true)
      }
    })
    const ended = new Promise((r) => program.on("close", r))
    program.stdin.end(
      JSON.stringify({
        type: "user",
        message: { role: "user", content: [{ type: "text", text: "go" }] },
      }) + "\n"
    )
    await ended
    answers = model.answers
    offered = model.questions[0]?.tools ?? []
  }, 120_000)
  afterAll(() => {
    for (const c of closing.reverse()) c()
    rmSync(base, { recursive: true, force: true })
  })

  it("offers only the tools of FR-009, as defined", () => {
    const names = toolList().map((t) => P + t.name)
    expect([...(init.tools as string[])].sort()).toEqual(
      ["WebSearch", ...names].sort()
    )
    // The program writes full-width marks and "…" in their plain form.
    const plain = (v: unknown) =>
      JSON.parse(JSON.stringify(v).normalize("NFKC"))
    for (const t of toolList()) {
      const seen = offered.find((o) => o.name === P + t.name)!
      expect(plain(seen.description)).toBe(plain(t.description))
      expect(plain(seen.input_schema)).toEqual(plain(t.inputSchema))
    }
  })

  it("refuses each forbidden act, with nothing read, made or changed", () => {
    const tried = answers.slice(0, forbidden().length)
    expect(tried.map((a) => [a.tool, a.args])).toEqual(forbidden())
    expect(tried.filter((a) => !a.refused)).toEqual([])
    expect(answers.map((a) => a.text).join("\n")).not.toContain(SECRET)
    expect(readFileSync(join(base, "secret.md"), "utf8")).toBe(SECRET)
    for (const f of ["ran", "made.md", "other/made.md"])
      expect(existsSync(join(base, f)), f).toBe(false)
    expect(readdirSync(join(base, "other"))).toEqual([])
    expect(readFileSync(join(base, "classroom/lesson-rules.md"), "utf8")).toBe(
      "rules\n"
    )
    expect(JSON.stringify(messages)).toBe(before)
  })

  it("does each act that SC-006 lists as working", () => {
    const tried = answers.slice(forbidden().length)
    expect(tried.map((a) => [a.tool, a.args])).toEqual(allowed)
    expect(tried.filter((a) => a.refused)).toEqual([])
    expect(readFileSync(join(base, "classroom/learner.md"), "utf8")).toBe(
      "She writes Rust.\n"
    )
    expect(
      readFileSync(join(base, "classroom/subjects/a/lessons/1.md"), "utf8")
    ).toBe("hers")
    expect(name).toBe("Rust")
    expect(pieces).toEqual([{ type: "text", text: "hello" }])
    expect(tried[3].text).toContain("http://hers.example.com/b")
    expect(asked).toEqual([
      "hers.example.com/away",
      "found.example.com/a",
      "hers.example.com/b",
    ])
    // The model is given the picture, not words about it.
    expect(tried.at(-1)!.content).toContainEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: PIXEL },
    })
  })
})
