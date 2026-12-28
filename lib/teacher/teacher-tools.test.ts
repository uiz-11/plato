import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET, POST } from "@/app/api/teacher-tools/route"
import { PIECE_SCHEMAS, type Piece } from "@/lib/chat/pieces"
import { fetchPublic } from "@/lib/chat/web"

import {
  addressesIn,
  MAX_ANSWER,
  MAX_BODY,
  openTools,
  TOOL_NAMES,
  toolList,
  type ChatMessage,
  type OpenTools,
} from "./teacher-tools"
import { checkOptions } from "@/lib/chat/options"

let base: string
let site: Server
let port: number
let asked: string[]
let slow: (() => void) | null
let tools: OpenTools
let key: string

/** The chat that T003 will read from the database. */
const chat = {
  on: true,
  pieces: [] as Piece[],
  options: null as string[] | null,
  name: null as string | null,
  all: [] as ChatMessage[],
  pictures: new Map<string, { type: string; data: Buffer }>(),
  running: () => chat.on,
  savePiece(p: Piece, options?: string[]) {
    if (!chat.on) return false
    chat.pieces.push(p)
    if (options) chat.options = options
    return true
  },
  hasOptions: () => chat.options !== null,
  nameSubject: (n: string) => chat.on && !!(chat.name = n),
  messages: (before?: number) =>
    chat.all
      .filter((m) => before === undefined || m.id < before)
      .sort((a, b) => b.id - a.id),
  picture: (id: string) => chat.pictures.get(id) ?? null,
  learnerWords: () =>
    chat.all.filter((m) => m.who === "learner").map((m) => m.text),
}

/** A page of the internet, served here. */
const fetchPage: typeof fetchPublic = (address, opts) =>
  fetchPublic(address, {
    ...opts,
    port,
    lookup: ((host: string, _: unknown, cb: (...a: unknown[]) => void) =>
      cb(null, [
        {
          address: host === "inside.example.com" ? "10.0.0.1" : "127.0.0.1",
          family: 4,
        },
      ])) as never,
    isPermittedAddress: (ip) => ip === "127.0.0.1",
  })

function start(folder = "turn", more = {}): OpenTools {
  mkdirSync(join(base, folder))
  return openTools(join(base, folder), {
    chat,
    memory: join(base, "classroom"),
    address: "http://127.0.0.1:3000/api/teacher-tools",
    fetchPage,
    ...more,
  })
}
const keyOf = (t: OpenTools): string =>
  JSON.parse(readFileSync(t.configPath, "utf8")).mcpServers.plato.headers
    .Authorization

const send = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://127.0.0.1:3000/api/teacher-tools", {
      method: "POST",
      headers: { authorization: key, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  )
async function ask(name: string, args: unknown = {}, authorization = key) {
  const res = await send(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    { authorization }
  )
  const { result } = await res.json()
  return {
    refused: result.isError === true,
    text: (result.content[0].text ?? "") as string,
    content: result.content[0],
  }
}
const say = (id: number, who: ChatMessage["who"], text: string) =>
  chat.all.push({ id, at: "2026-12-24 15:02", who, text, pictures: [] })

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), "plato-tools-"))
  mkdirSync(join(base, "classroom"))
  writeFileSync(join(base, "classroom/learner.md"), "She has a cat.\n")
  Object.assign(chat, {
    on: true,
    pieces: [],
    options: null,
    name: null,
    all: [],
  })
  chat.pictures.clear()
  asked = []
  slow = null
  site = createServer((req, res) => {
    asked.push(`${req.headers.host!.split(":")[0]} ${req.url}`)
    if (req.url === "/away")
      return res
        .writeHead(302, { location: "http://inside.example.com/" })
        .end()
    if (req.url === "/gone") return res.writeHead(404).end()
    if (req.url === "/slow") return void slow?.()
    const body =
      req.url === "/long"
        ? Array.from({ length: 4000 }, (_, i) => `<p>Line ${i}.</p>`).join("")
        : "<p>The heap is a pool.</p>"
    res.writeHead(200, { "content-type": "text/html" }).end(body)
  })
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r))
  port = (site.address() as AddressInfo).port
  tools = start()
  key = keyOf(tools)
  tools.checked(true)
})
afterEach(() => {
  tools.close()
  site.closeAllConnections()
  site.close()
  rmSync(base, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe("the definitions (D26, D28)", () => {
  type S = {
    properties?: Record<string, S>
    items?: S
    required?: string[]
    enum?: string[]
    type?: string
  }
  it("names the fields of a diagram as the check knows them", () => {
    const page = toolList()[0].inputSchema as S
    const known = PIECE_SCHEMAS[3].properties as unknown as Record<string, S>
    for (const f of ["boxes", "arrows"])
      expect(page.properties![f].items).toEqual(known[f].items)
    const mine = Object.keys(page.properties!)
    // Every field of the three kinds, but the point of an outline.
    const theirs = [0, 1, 3].flatMap((i) =>
      Object.keys(PIECE_SCHEMAS[i].properties)
    )
    // And the options of a question, which are the chat's own (v3.2 FR-001).
    expect(new Set(mine)).toEqual(
      new Set([...theirs.filter((f) => f !== "point"), "options"])
    )
    expect(page.properties!.type.enum).toEqual(["text", "question", "diagram"])
  })

  it("gives an example that is shown", async () => {
    const [page] = toolList()
    const example = page.description.slice(page.description.indexOf("{"))
    expect(await ask("write_page", JSON.parse(example))).toMatchObject({
      refused: false,
    })
    expect(chat.pieces).toHaveLength(1)
  })

  it("refuses a field it does not name, a missing one and a wrong type, in every tool", async () => {
    const VALID: Record<string, Record<string, unknown>> = {
      write_page: { type: "text", text: "a" },
      name_subject: { name: "Rust" },
      look_back: { before: 9 },
      see_picture: { id: "p1" },
      memory_list: { from: 0 },
      memory_search: { words: "cat" },
      memory_read: { path: "learner.md", from: 0 },
      memory_write: { path: "a.md", text: "a" },
      memory_edit: { path: "learner.md", old: "a cat", text: "a dog" },
      read_page: { address: "http://a.example.com/", from: 0 },
    }
    chat.pictures.set("p1", { type: "image/png", data: Buffer.from("x") })
    tools.found(["https://a.example.com/"])
    expect(Object.keys(VALID)).toEqual(TOOL_NAMES)
    for (const { name, inputSchema } of toolList()) {
      const s = inputSchema as S
      const good = VALID[name]
      expect(await ask(name, { ...good, extra: 1 }), name).toMatchObject({
        refused: true,
        text: expect.stringContaining('no field "extra"'),
      })
      for (const f of Object.keys(good)) {
        const wrong = s.properties![f].type === "string" ? 5 : "x"
        expect((await ask(name, { ...good, [f]: wrong })).text, f).toMatch(
          new RegExp(`^${f} is `)
        )
      }
      for (const f of s.required ?? []) {
        const rest = { ...good }
        delete rest[f]
        expect((await ask(name, rest)).text, f).toBe(`${f} is missing.`)
      }
      expect(chat.pieces, name).toHaveLength(name === "write_page" ? 0 : 1)
      expect((await ask(name, good)).refused, name).toBe(false)
    }
  })
})

describe("the key (D22, D23, D25)", () => {
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" }
  it("alone opens the route, and only until the call is closed", async () => {
    const shut = async (authorization: string, more = {}) => {
      const res = await send(list, { authorization, ...more })
      expect(res.status).toBe(401)
      expect(await res.text()).toBe("")
    }
    expect((await send(list)).status).toBe(200)
    await shut("")
    await shut("Bearer ")
    await shut("Bearer passcode", { cookie: "plato_session=passcode" })
    await shut(key.slice(0, -1))
    await shut(key.replace("Bearer ", "Basic "))
    tools.close()
    await shut(key)
  })

  it("is in a file only this account can read, gone when the call closes", () => {
    expect(statSync(tools.configPath).mode & 0o777).toBe(0o600)
    tools.close()
    expect(existsSync(tools.configPath)).toBe(false)
  })

  it("belongs to one call", async () => {
    const other = start("other")
    other.checked(true)
    tools.close()
    expect((await ask("memory_list", {}, keyOf(other))).refused).toBe(false)
    other.close()
  })

  it("lets nothing through until the program is checked", async () => {
    const early = start("early")
    key = keyOf(early)
    expect((await send(list)).status).toBe(200)
    let done = false
    const calls = Promise.all([
      ask("write_page", { type: "text", text: "a" }),
      ask("name_subject", { name: "Rust" }),
      ask("memory_edit", { path: "learner.md", text: "x" }),
    ]).then((r) => ((done = true), r))
    await new Promise((r) => setTimeout(r, 50))
    expect(done).toBe(false)
    expect(chat.pieces).toEqual([])
    early.checked(true)
    expect((await calls).map((r) => r.refused)).toEqual([false, false, false])
    expect(chat.pieces).toHaveLength(1)
    early.close()
  })

  it("refuses every tool when the check fails, never comes, or the call closes", async () => {
    const before = readFileSync(join(base, "classroom/learner.md"), "utf8")
    for (const end of ["fails", "never", "closes"] as const) {
      const bad = start(end, { checkWaitMs: 60 })
      const theirs = keyOf(bad)
      const calls = TOOL_NAMES.map((n) =>
        ask(
          n,
          n === "write_page"
            ? { type: "text", text: "a" }
            : n === "name_subject"
              ? { name: "Rust" }
              : n === "memory_edit"
                ? { path: "learner.md", text: "x" }
                : {},
          theirs
        )
      )
      await new Promise((r) => setTimeout(r, 10))
      if (end === "fails") bad.checked(false)
      if (end === "closes") bad.close()
      for (const r of await Promise.all(calls))
        expect(r).toMatchObject({
          refused: true,
          text: expect.stringContaining("closed"),
        })
      bad.close()
    }
    expect(chat.pieces).toEqual([])
    expect(chat.name).toBeNull()
    expect(readFileSync(join(base, "classroom/learner.md"), "utf8")).toBe(
      before
    )
  })

  it("refuses a request that was still arriving when the call closed", async () => {
    let rest!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({
      start: (c) => void (rest = c),
    })
    const res = POST(
      new Request("http://127.0.0.1/", {
        method: "POST",
        headers: { authorization: key },
        body,
        duplex: "half",
      } as RequestInit)
    )
    await new Promise((r) => setTimeout(r, 10))
    tools.close()
    const args = { type: "text", text: "a" }
    rest.enqueue(
      new TextEncoder().encode(
        JSON.stringify({
          id: 1,
          method: "tools/call",
          params: { name: "write_page", arguments: args },
        })
      )
    )
    rest.close()
    expect((await (await res).json()).result.isError).toBe(true)
    expect(chat.pieces).toEqual([])
  })

  it("writes nothing for a turn that is over", async () => {
    chat.on = false
    for (const [name, args] of [
      ["write_page", { type: "text", text: "a" }],
      ["name_subject", { name: "Rust" }],
      ["memory_write", { path: "a.md", text: "a" }],
      ["memory_edit", { path: "learner.md", text: "x" }],
    ] as const)
      expect((await ask(name, args)).text, name).toMatch(/closed/)
    expect(await ask("memory_list")).toMatchObject({
      text: "learner.md (15 bytes)",
    })
  })
})

describe("the protocol (D21)", () => {
  it("answers what the program asks and nothing else", async () => {
    const hello = await send({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    })
    expect((await hello.json()).result.protocolVersion).toBe("2025-11-25")
    expect(
      (await send({ jsonrpc: "2.0", method: "notifications/initialized" }))
        .status
    ).toBe(202)
    const none = await send({ jsonrpc: "2.0", id: 2, method: "prompts/list" })
    expect((await none.json()).error.code).toBe(-32601)
    expect((await send("{")).status).toBe(400)
    expect((await send("[]")).status).toBe(400)
    expect((await send("x".repeat(MAX_BODY + 1))).status).toBe(413)
    const get = new Request("http://127.0.0.1/", {
      headers: { authorization: key },
    })
    expect((await GET(get)).status).toBe(405)
    for (const name of ["Bash", "toString", 5])
      expect((await ask(name as string)).text).toBe("There is no such tool.")
  })

  it("keeps an error's own words from the teacher", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    rmSync(join(base, "classroom"), { recursive: true })
    const r = await ask("memory_list")
    expect(r.refused).toBe(true)
    expect(r.text).not.toContain(base)
    expect(log).toHaveBeenCalledOnce()
  })
})

describe("a question with options (v3.2 T001)", () => {
  const question = (options: unknown) => ({
    type: "question",
    text: "Which?",
    options,
  })

  it("names the field, with the limits the check uses (v3.2 D43)", () => {
    const [page] = toolList()
    const { description } = page.inputSchema.properties!.options
    const [fewest, most, wide] = description!.match(/\d+/g)!.map(Number)
    const given = (n: number, w = 1) =>
      checkOptions(Array.from({ length: n }, (_, i) => `${i}`.padEnd(w, "x")))
    expect([given(fewest).ok, given(most).ok]).toEqual([true, true])
    expect([given(fewest - 1).ok, given(most + 1).ok]).toEqual([false, false])
    expect([given(2, wide).ok, given(2, wide + 1).ok]).toEqual([true, false])
  })

  it("is taken with its options, trimmed", async () => {
    expect(await ask("write_page", question([" a ", "b"]))).toMatchObject({
      refused: false,
    })
    expect(chat.pieces).toEqual([{ type: "question", text: "Which?" }])
    expect(chat.options).toEqual(["a", "b"])
  })

  it("is refused whole for bad options, and then taken with good ones", async () => {
    for (const [given, words] of [
      [["a"], /not 1.*send the question again/],
      ["a, b", /^options is a list/],
      [["a", 2], /^Each of options is text/],
    ] as const)
      expect((await ask("write_page", question(given))).text).toMatch(words)
    expect(chat.pieces).toEqual([])
    expect((await ask("write_page", question(["a", "b"]))).refused).toBe(false)
    expect(chat.pieces).toHaveLength(1)
  })

  it("is the only kind that has options", async () => {
    const r = await ask("write_page", {
      type: "text",
      text: "a",
      options: ["a", "b"],
    })
    expect(r.text).toBe("A text piece has no options. Its fields: type, text.")
    expect(chat.pieces).toEqual([])
  })

  it("is named among a question's fields", async () => {
    const r = await ask("write_page", {
      type: "question",
      text: "Which?",
      description: "a box",
    })
    expect(r.text).toBe(
      "A question piece has no description. Its fields: type, text, options."
    )
  })

  it("ends the answer: no piece is taken after it", async () => {
    await ask("write_page", question(["a", "b"]))
    for (const args of [{ type: "text", text: "more" }, question(["c", "d"])])
      expect((await ask("write_page", args)).text).toMatch(
        /question with options ends this answer/
      )
    expect(chat.pieces).toHaveLength(1)
    expect((await ask("name_subject", { name: "Rust" })).refused).toBe(false)
  })
})

describe("write_page and name_subject", () => {
  it("saves the piece as the page draws it", async () => {
    await ask("write_page", { type: "question", text: "Why?" })
    expect(chat.pieces).toEqual([{ type: "question", text: "Why?" }])
    await ask("name_subject", { name: "  Rust  basics " })
    expect(chat.name).toBe("Rust basics")
  })

  it("refuses the kinds and fields of a lesson, and says which it takes", async () => {
    const outline = await ask("write_page", { type: "outline" })
    expect(outline.text).toBe("type is one of: text, question, diagram.")
    for (const [args, words] of [
      [{ type: "text", text: "a", point: "1" }, /no field "point"/],
      [{ type: "text", text: "a", boxes: [] }, /text piece has no boxes/],
      [{ type: "text", text: " " }, /needs text/],
      [{ type: "text", text: "懂".repeat(4001) }, /over 4000/],
      [{ type: "diagram", boxes: [{ id: "a", words: "a" }] }, /description/],
      [
        {
          type: "diagram",
          boxes: [{ id: "a", words: "a", colour: "red" }],
          description: "a",
        },
        /no field "colour"/,
      ],
    ] as const)
      expect((await ask("write_page", args)).text).toMatch(words)
    expect(chat.pieces).toEqual([])
    for (const name of ["  ", "x".repeat(81)])
      expect((await ask("name_subject", { name })).refused).toBe(true)
    expect(chat.name).toBeNull()
  })

  it("refuses a diagram that would show only as its description (D27)", async () => {
    const d = (words: string, small: string, arrows: unknown[]) => ({
      type: "diagram",
      boxes: [
        { id: "a", words, small: { words: small } },
        { id: "b", words: "b" },
      ],
      arrows,
      description: "a and b",
    })
    const to = { from: "a", to: "b" }
    const wide = await ask("write_page", d("懂".repeat(9), "123456789", [to]))
    expect(wide.text).toContain(`"${"懂".repeat(9)}" is 18 wide, at most 16`)
    expect(wide.text).toContain('"123456789" is 9 wide, at most 8')
    expect((await ask("write_page", d("a", "s", [to, to]))).text).toMatch(
      /twice/
    )
    expect(
      (await ask("write_page", d("a", "s", [{ from: "a", to: "a" }]))).text
    ).toMatch(/same box/)
    expect(chat.pieces).toEqual([])
    expect((await ask("write_page", d("a", "s", [to]))).refused).toBe(false)
  })
})

describe("long answers (D29)", () => {
  it("gives a file in parts that make the whole", async () => {
    const whole = Array.from({ length: 5000 }, (_, i) => `𠮷 line ${i}`).join(
      "\n"
    )
    for (const text of [whole, "a" + "𠮷".repeat(30_000)]) {
      rmSync(join(base, "classroom/long.md"), { force: true })
      writeFileSync(join(base, "classroom/long.md"), text)
      let all = ""
      let parts = 0
      for (let from: number | undefined = 0; from !== undefined; parts++) {
        const r = await ask("memory_read", { path: "long.md", from })
        expect(r.text.length).toBeLessThanOrEqual(MAX_ANSWER)
        expect(r.text).not.toMatch(/\p{Surrogate}/u)
        const more = /\n\[There is more: call again with from: (\d+)\]$/.exec(
          r.text
        )
        all += more ? r.text.slice(0, more.index) : r.text
        from = more ? Number(more[1]) : undefined
      }
      expect(parts).toBeGreaterThan(2)
      expect(all).toBe(text)
    }
    expect(
      (await ask("memory_read", { path: "long.md", from: 99_999 })).text
    ).toMatch(/nothing from there/)
  })

  it("looks back from the newest message to the first, none missing or twice", async () => {
    for (let i = 1; i <= 60; i++)
      say(i, i % 2 ? "learner" : "teacher", `m${i} ` + "x".repeat(1500))
    chat.all[59].pictures = ["p7"]
    const seen: number[] = []
    let before: number | undefined
    let calls = 0
    do {
      const { text } = await ask("look_back", before ? { before } : {})
      expect(text.length).toBeLessThanOrEqual(MAX_ANSWER)
      if (!calls++)
        expect(text).toMatch(
          /^#60 · 2026-12-24 15:02 · teacher · pictures: p7\nm60 /
        )
      seen.push(...[...text.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1])))
      const more = /call again with before: (\d+)\]$/.exec(text)
      before = more ? Number(more[1]) : undefined
    } while (before !== undefined)
    expect(calls).toBeGreaterThan(3)
    expect(seen).toEqual(Array.from({ length: 60 }, (_, i) => 60 - i))
  })

  it("cuts one message that is longer than an answer, and goes on after it", async () => {
    say(1, "learner", "first")
    say(2, "learner", "y".repeat(MAX_ANSWER * 2))
    const { text } = await ask("look_back")
    expect(text.length).toBeLessThanOrEqual(MAX_ANSWER)
    expect(text).toMatch(/This message is longer.*before: 2\]$/)
    expect((await ask("look_back", { before: 2 })).text).toContain("first")
  })

  it("keeps a search of long lines under the limit, and cuts each", async () => {
    const lines = Array.from({ length: 100 }, () => "cat " + "z".repeat(1500))
    writeFileSync(join(base, "classroom/wide.md"), lines.join("\n"))
    const { text } = await ask("memory_search", { words: "cat" })
    expect(text.length).toBeLessThanOrEqual(MAX_ANSWER)
    const shown = text.match(/^\S+:\d+: .*…$/gm)!
    // The first line shown is in learner.md; 100 more hold the word.
    expect(text).toContain(`${100 - shown.length} more lines are left out`)
    expect(shown.length).toBeGreaterThan(10)
    for (const l of shown) expect(l.length).toBeLessThan(1_100)
  })

  it("lists more files than fit in one answer, in parts", async () => {
    const names = Array.from(
      { length: 400 },
      (_, i) => `${"long-name-".repeat(6)}${i}.md`
    )
    for (const n of names) writeFileSync(join(base, "classroom", n), "x")
    let all = ""
    let parts = 0
    for (let from: number | undefined = 0; from !== undefined; parts++) {
      const { text } = await ask("memory_list", { from })
      expect(text.length).toBeLessThanOrEqual(MAX_ANSWER)
      const more = /\n\[There is more: call again with from: (\d+)\]$/.exec(
        text
      )
      all += more ? text.slice(0, more.index) : text
      from = more ? Number(more[1]) : undefined
    }
    expect(parts).toBeGreaterThan(1)
    expect(all.split("\n").map((l) => l.replace(/ \(.*/, ""))).toEqual(
      [...names, "learner.md"].sort()
    )
  })

  it("says how many lines of a search it left out", async () => {
    writeFileSync(
      join(base, "classroom/many.md"),
      Array.from({ length: 130 }, (_, i) => `cat ${i}`).join("\n")
    )
    expect((await ask("memory_search", { words: "CAT" })).text).toMatch(
      /31 more lines are left out/
    )
    expect((await ask("memory_search", { words: "dog" })).refused).toBe(false)
  })
})

describe("see_picture (D30)", () => {
  it("gives a picture of this chat and no other", async () => {
    const data = Buffer.from([1, 2, 3])
    chat.pictures.set("p1", { type: "image/jpeg", data })
    expect((await ask("see_picture", { id: "p1" })).content).toEqual({
      type: "image",
      data: data.toString("base64"),
      mimeType: "image/jpeg",
    })
    expect((await ask("see_picture", { id: "p2" })).refused).toBe(true)
  })
})

describe("read_page (D35 to D37)", () => {
  const read = (address: string, from?: number) =>
    ask("read_page", { address, ...(from === undefined ? {} : { from }) })

  it("opens what a search returned or the learner wrote, and nothing else", async () => {
    tools.found(["https://found.example.com/a/", "not an address"])
    say(1, "learner", "看这个http://hers.example.com/b，谢谢")
    say(2, "teacher", "http://mine.example.com/c")
    expect((await read("http://found.example.com/a")).text).toContain(
      "The heap is a pool."
    )
    expect((await read("http://hers.example.com/b")).refused).toBe(false)
    for (const a of [
      "http://mine.example.com/c",
      "http://hers.example.com/b?q=secret",
      "http://hers.example.com/",
      "not an address",
      "",
    ])
      expect((await read(a)).text, a).toMatch(/You can only open/)
    expect(asked).toEqual(["found.example.com /a", "hers.example.com /b"])
  })

  it("refuses a private address, written or led to", async () => {
    say(
      1,
      "learner",
      "http://10.0.0.1/ http://localhost/ http://open.example.com/away http://inside.example.com/ ftp://a.example.com/"
    )
    for (const a of [
      "http://10.0.0.1/",
      "http://localhost/",
      "http://inside.example.com/",
      "http://open.example.com/away",
    ])
      expect((await read(a)).text, a).toMatch(/not on the public internet/)
    expect(asked).toEqual(["open.example.com /away"])
  })

  it("says what went wrong at the site", async () => {
    say(1, "learner", "http://a.example.com/gone")
    expect((await read("http://a.example.com/gone")).text).toBe(
      "The site answered 404."
    )
  })

  it("gives the rest of a page without asking the site again", async () => {
    say(1, "learner", "http://a.example.com/long")
    const first = await read("http://a.example.com/long")
    expect(first.text).toMatch(/not from the learner/)
    const from = Number(/from: (\d+)\]$/.exec(first.text)![1])
    expect((await read("http://a.example.com/long", from)).text).toMatch(
      /^Line \d+\./
    )
    expect(asked).toHaveLength(1)
  })

  it("stops with the turn", async () => {
    say(1, "learner", "http://a.example.com/slow")
    const reached = new Promise<void>((r) => (slow = r))
    const call = read("http://a.example.com/slow")
    await reached
    tools.close()
    expect((await call).text).toMatch(/closed/)
  })
})

describe("addresses in the learner's words (D36)", () => {
  it.each([
    ["see https://a.com/b.", "https://a.com/b"],
    ["(https://a.com/b)", "https://a.com/b"],
    [
      "https://en.wikipedia.org/wiki/Rust_(film)",
      "https://en.wikipedia.org/wiki/Rust_(film)",
    ],
    ["https://a.com/b看这个", "https://a.com/b"],
    ["https://zh.wikipedia.org/wiki/堆", "https://zh.wikipedia.org/wiki/堆"],
    ["[x](https://a.com/b)", "https://a.com/b"],
    ["HTTPS://a.com/b", "HTTPS://a.com/b"],
  ])("%s", (words, address) => {
    expect(addressesIn(words)).toContain(address)
  })
  it("takes nothing else", () => {
    expect(addressesIn("a.com file:///etc/hosts ftp://a.com")).toEqual([])
  })
})
