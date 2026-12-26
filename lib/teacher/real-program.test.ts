// The real `claude` program against a scripted model on this computer (v3 T001
// D18): no usage. It runs only when asked, on a Mac with the program:
//   PLATO_REAL_CLAUDE=/opt/homebrew/bin/claude npx vitest run lib/teacher/real-program
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { teacherWorld } from "@/test/teacher"

import { runTeacher, type TeacherCall } from "./claude"

const PROGRAM = process.env.PLATO_REAL_CLAUDE
const RESETS = Math.floor(Date.now() / 1000) + 3600

type Mode = "text" | "tool" | "search" | "limit"
let mode: Mode = "text"
/** The pictures of the last request, as the model got them. */
let got: number[] = []
/** The line right before each of them. */
let lines: (string | undefined)[] = []

function model(): Server {
  return createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    if (
      !req.url?.startsWith("/v1/messages") ||
      req.url.includes("count_tokens")
    )
      return void res
        .writeHead(200, { "content-type": "application/json" })
        .end('{"input_tokens":1}')
    if (mode === "limit")
      return void res
        .writeHead(429, {
          "content-type": "application/json",
          "anthropic-ratelimit-unified-status": "rejected",
          "anthropic-ratelimit-unified-reset": String(RESETS),
          "anthropic-ratelimit-unified-representative-claim": "five_hour",
        })
        .end(
          '{"type":"error","error":{"type":"rate_limit_error","message":"limit"}}'
        )
    const ask = JSON.parse(body)
    const searching = ask.tools?.some((t: { type?: string }) =>
      t.type?.startsWith("web_search")
    )
    const answered = JSON.stringify(ask.messages.at(-1)).includes("tool_result")
    if (!searching && !answered) {
      const blocks = ask.messages.flatMap((m: { content: unknown }) =>
        [m.content].flat()
      ) as { type?: string; text?: string }[]
      lines = blocks.flatMap((c, i) =>
        c.type === "image" ? [blocks[i - 1]?.text] : []
      )
      got = ask.messages
        .flatMap((m: { content: unknown }) => [m.content].flat())
        .filter((c: { type?: string }) => c.type === "image")
        .map(
          (c: { source: { data: string } }) =>
            Buffer.from(c.source.data, "base64").length
        )
    }
    res.writeHead(200, { "content-type": "text/event-stream" })
    const send = (type: string, data: object) =>
      res.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
      )
    const usage = { input_tokens: 1, output_tokens: 1 }
    send("message_start", {
      message: {
        id: `msg_${crypto.randomUUID()}`,
        type: "message",
        role: "assistant",
        model: ask.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage,
      },
    })
    const block = (index: number, start: object, delta?: object) => {
      send("content_block_start", { index, content_block: start })
      if (delta) send("content_block_delta", { index, delta })
      send("content_block_stop", { index })
    }
    const use = (name: string, input: object) =>
      block(
        0,
        { type: "tool_use", id: "toolu_1", name, input: {} },
        { type: "input_json_delta", partial_json: JSON.stringify(input) }
      )
    let stop = "end_turn"
    if (searching) {
      block(0, {
        type: "server_tool_use",
        id: "srvtoolu_1",
        name: "web_search",
        input: { query: "cats" },
      })
      block(1, {
        type: "web_search_tool_result",
        tool_use_id: "srvtoolu_1",
        content: [
          {
            type: "web_search_result",
            title: "Cats",
            url: "https://example.com/cats",
            encrypted_content: "x",
            page_age: null,
          },
        ],
      })
    } else if (mode === "tool" && !answered) {
      stop = "tool_use"
      use("mcp__plato__write_page", { text: "from the model" })
    } else if (mode === "search" && !answered) {
      stop = "tool_use"
      use("WebSearch", { query: "cats" })
    } else
      block(
        0,
        { type: "text", text: "" },
        { type: "text_delta", text: "closing words" }
      )
    send("message_delta", {
      delta: { stop_reason: stop, stop_sequence: null },
      usage,
    })
    send("message_stop", {})
    res.end()
  })
}

describe.skipIf(!PROGRAM)("the real program", { timeout: 60_000 }, () => {
  let world: Awaited<ReturnType<typeof teacherWorld>>
  const api = model()
  let base = ""

  beforeAll(async () => {
    world = await teacherWorld()
    world.profile("model: claude-sonnet-5-6\neffort: medium")
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r))
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    api.close()
    await world.close()
  })

  async function answer(
    how: Mode,
    over: Partial<TeacherCall> = {},
    signIn: Record<string, string> = { ANTHROPIC_API_KEY: "made-up" }
  ) {
    mode = how
    const made = world.call(over)
    await runTeacher(
      {
        ...world.deps,
        program: PROGRAM!,
        env: {
          ...signIn,
          ANTHROPIC_BASE_URL: base,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        },
      },
      made.call
    )
    return made
  }

  it("passes the check and hands back its closing words", async () => {
    const made = await answer("text")
    expect(made.key()?.checked).toEqual([true])
    expect(made.ends).toEqual([{ kind: "done", words: ["closing words"] }])
  })

  it("writes through the tool server", async () => {
    const made = await answer("tool")
    expect(made.key()?.pieces).toEqual(["from the model"])
    expect(made.ends).toEqual([{ kind: "done", words: [] }])
  })

  it("gives a limit's time", async () => {
    const made = await answer(
      "limit",
      {},
      { CLAUDE_CODE_OAUTH_TOKEN: "made-up" }
    )
    expect(made.ends).toEqual([
      { kind: "failed", failure: "usage_limit", resetsAt: RESETS * 1000 },
    ])
  })

  it("says when nothing is signed in", async () => {
    const made = await answer("text", {}, {})
    expect(made.ends).toEqual([
      { kind: "failed", failure: "signed_out", resetsAt: undefined },
    ])
  })

  it("starts a session that is not there anew", async () => {
    const made = await answer("text", { first: false })
    expect(made.lost).toHaveLength(1)
    expect(made.ends).toEqual([{ kind: "done", words: ["closing words"] }])
  })

  it("hands over the addresses of a web search", async () => {
    const made = await answer("search")
    expect(made.key()?.found).toEqual(["https://example.com/cats"])
  })

  it("takes eight pictures of 1 MB in one message, each after its line (D91, D92)", async () => {
    const ppm = join(world.root, "noise.ppm")
    const jpg = join(world.root, "noise.jpg")
    writeFileSync(
      ppm,
      Buffer.concat([
        Buffer.from("P6 2000 1400 255\n"),
        randomBytes(2000 * 1400 * 3),
      ])
    )
    execFileSync("sips", [
      ...["-s", "format", "jpeg", "-s", "formatOptions", "30"],
      ...[ppm, "--out", jpg],
    ])
    const picture = readFileSync(jpg)
    expect(picture.length).toBeGreaterThan(950_000)
    expect(picture.length).toBeLessThanOrEqual(1_048_576)
    const source = {
      type: "base64",
      media_type: "image/jpeg",
      data: picture.toString("base64"),
    }
    const made = await answer("text", {
      content: () => [
        { type: "text", text: "go" },
        ...Array.from({ length: 8 }, (_, i) => [
          { type: "text", text: `Picture ${i + 1}:` },
          { type: "image", source },
        ]).flat(),
      ],
    })
    expect(made.ends).toEqual([{ kind: "done", words: ["closing words"] }])
    expect(got).toHaveLength(8)
    expect(lines).toEqual(
      Array.from({ length: 8 }, (_, i) => `Picture ${i + 1}:`)
    )
    console.info("Pictures as the model got them, in bytes:", got)
  })
})
