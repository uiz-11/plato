import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { addTraceProcessor, Agent, Runner, Usage } from "@openai/agents-core"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT, type TutorScript } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import { callbackUri } from "@/lib/chatgpt/provider"
import type { Db } from "@/lib/db/client"
import { entry, lesson, lookup, turn } from "@/lib/db/schema"
import { startupProblems } from "@/lib/env"
import { createTestDb } from "@/test/db"
import { otherCopy } from "@/test/other-copy"

import { say, stop } from "./actions"
import { failureOf, idle, type CallDeps } from "./call"
import { PAGE_TOOL } from "./context"
import { deleteSubject } from "../teacher/delete-subject"
import {
  inputLimit,
  inputLimitProblem,
  usageCap,
  usageCapProblem,
} from "./limit-hooks"
import { failOrphans } from "../teacher/lessons"
import {
  BAD_ARGUMENTS,
  type Lookup,
  type LookupContext,
  recordOf,
} from "./lookups"
import { seedV2 } from "./seed"
import { LAST_STEP_LINE, NO_ROOM, NO_SUCH_TOOL } from "./steps"

// A turn as a run of steps (v2.4 T001; plan: SC-002; decisions D1–D19), with
// the scripted tutor and stand-in lookup tools.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection
let deps: CallDeps
/** What the stand-ins were asked, in order: `name query`. */
let asked: string[]
/** What `read_page` answers, by query; else a short line. */
let answers: Map<string, string>
/** Held queries: resolved by `letGo`. */
let held: Map<string, (() => void)[]>
let holding: Set<string>
let contexts: LookupContext[]

const standIn = (name: string, kind: "search" | "page"): Lookup => ({
  tool: {
    type: "function",
    name,
    description: `Stand-in ${name}`,
    strict: false,
    parameters: {
      type: "object",
      properties: { q: { type: "string" } },
      required: ["q"],
    },
  },
  kind,
  web: true,
  parse: (args) =>
    typeof (args as { q?: unknown }).q === "string" ? args : null,
  query: (parsed) => (parsed as { q: string }).q,
  async run(parsed, context) {
    const { q } = parsed as { q: string }
    asked.push(`${name} ${q}`)
    contexts.push(context)
    if (q === "throws") throw new Error("broken tool")
    if (holding.has(q))
      await new Promise<void>((resolve) =>
        held.set(q, [...(held.get(q) ?? []), resolve])
      )
    if (q === "fails")
      return { outcome: "failed", reason: "status", output: "No." }
    return { outcome: "ok", output: answers.get(q) ?? `found ${q}` }
  },
})
const letGo = () => {
  holding.clear()
  held.forEach((all) => all.forEach((r) => r()))
  held.clear()
}

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-steps-"))
  fake = new FakeChatGPT("https://chatgpt.fake.test")
  clearJwksCache()
  clearDiscoveryCache()
  chatgpt = new ChatGPTConnection({
    db,
    store: new CredentialStore(join(dir, "credentials")),
    endpoints: fake.endpoints,
    fetch: fake.fetch,
    revoke: { sleep: async () => {} },
  })
  const { url } = chatgpt.beginAuthorization({ redirectUri: callbackUri(1455) })
  const r = await chatgpt.completeAuthorization(
    new URL(await fake.authorize(url)).searchParams
  )
  if (r.outcome !== "connected") throw new Error(r.outcome)
  asked = []
  answers = new Map()
  held = new Map()
  holding = new Set()
  contexts = []
  deps = {
    db,
    connection: chatgpt,
    now: () => Date.now(),
    prepare: false,
    lookups: [standIn("search", "search"), standIn("read_page", "page")],
  }
  seedV2(db, {
    subjects: [
      {
        id: "s1",
        name: "Istio",
        points: [{ id: "p1", text: "What a proxy does" }],
        lessons: [{ id: "l1", number: 1, started: true }],
      },
    ],
  })
})

afterEach(async () => {
  letGo()
  await idle()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

/** From here, a failed send throws as another bundled copy would. */
const fromOtherCopy = () => {
  const real = chatgpt.respond.bind(chatgpt)
  vi.spyOn(chatgpt, "respond").mockImplementation((...args) =>
    real(...args).catch((e) => {
      throw otherCopy(e)
    })
  )
}

const text = (s: string) => ({ type: "text", text: s })
const question = (s: string) => ({ type: "question", text: s })
const search = (q: string) => ({ name: "search", arguments: { q } })
const read = (q: string) => ({ name: "read_page", arguments: { q } })
const step = (lookups: TutorScript["lookups"], extra: TutorScript = {}) => ({
  tutor: { lookups, ...extra },
})
const write = (extra: TutorScript = {}) => ({
  tutor: { pieces: [question("And you?")], ...extra },
})
const script = (...s: Parameters<FakeChatGPT["respondWith"]>) =>
  fake.respondWith(...s)

let messages = 0
const send = async () => {
  say(deps, "l1", { id: `m-000000${++messages}`, text: "hello" })
  await idle()
}
interface Sent {
  model: string
  input: Record<string, unknown>[]
  tools: { name: string }[]
  tool_choice: unknown
  parallel_tool_calls: boolean
  include?: string[]
  reasoning?: unknown
  text?: unknown
}
const sent = () =>
  fake.requestsTo("/v1/responses").map((r) => r.body as unknown as Sent)
const modelReads = () => fake.requestsTo("/v1/models").length
const rows = () =>
  db
    .select()
    .from(lookup)
    .orderBy(lookup.id)
    .all()
    .map((r) => [r.step, r.kind, r.outcome, r.reason])
const queries = () =>
  db
    .select()
    .from(lookup)
    .orderBy(lookup.id)
    .all()
    .map((r) => [r.query, r.outcome, r.reason])
const turns = () => db.select().from(turn).orderBy(turn.seq).all()
const texts = () =>
  db
    .select()
    .from(entry)
    .all()
    .filter((e) => e.who === "tutor")
    .map((e) => (JSON.parse(e.body) as { text: string }).text)
const outputsIn = (request: Sent) =>
  request.input
    .filter((i) => i.type === "function_call_output")
    .map((i) => i.output)
const developerIn = (request: Sent) => JSON.stringify(request.input.at(-1))

describe("a turn that looks nothing up", () => {
  it("is one step with one `write` row, sending what it sent before", async () => {
    deps.lookups = []
    script(write())
    await send()
    expect(sent()).toHaveLength(1)
    expect(Object.keys(sent()[0])).toEqual([
      "instructions",
      "input",
      "tools",
      "tool_choice",
      "parallel_tool_calls",
      "model",
      "store",
      "stream",
    ])
    expect(sent()[0].tools).toEqual(JSON.parse(JSON.stringify([PAGE_TOOL])))
    expect(rows()).toEqual([[1, "write", "ok", null]])
    expect(turns()[0]).toMatchObject({ inputTokens: 10, outputTokens: 5 })
  })

  it("is what the first meeting and the closing turn are: page only", async () => {
    db.update(lesson).set({ agreedAt: null }).run()
    script(write())
    await send()
    db.update(lesson).set({ agreedAt: 1, finalTurn: true }).run()
    script(write())
    await send()
    expect(sent().map((r) => r.tools.map((x) => x.name))).toEqual([
      ["page"],
      ["page"],
    ])
  })

  it("is what a follow-up that asks for a question is", async () => {
    script({ tutor: { pieces: [text("no question")] } }, write())
    await send()
    expect(sent().map((r) => r.tools.length)).toEqual([3, 1])
  })
})

describe("a turn with lookup tools", () => {
  it("offers every tool, requires a call, and carries each step back", async () => {
    script(step([search("tides")], { reasoning: true }), write())
    await send()
    const [first, second] = sent()
    expect(first).toMatchObject({
      model: "gpt-fake-1",
      tool_choice: "required",
      parallel_tool_calls: true,
      include: ["reasoning.encrypted_content"],
    })
    expect(first.tools.map((x) => x.name)).toEqual([
      "page",
      "search",
      "read_page",
    ])
    expect(first).not.toHaveProperty("reasoning")
    expect(first).not.toHaveProperty("text")
    // The next step's input: the first's, the items as received, and one
    // output for each call.
    const added = second.input.slice(first.input.length)
    expect(added.map((i) => i.type)).toEqual([
      "reasoning",
      "function_call",
      "function_call_output",
    ])
    expect(added[0]).toHaveProperty("encrypted_content")
    expect(added[1]).toMatchObject({ name: "search" })
    expect(added[2]).toMatchObject({
      call_id: added[1].call_id,
      output: "found tides",
    })
    expect(modelReads()).toBe(1)
    expect(texts()).toEqual(["And you?"])
    expect(turns()[0]).toMatchObject({
      state: "done",
      inputTokens: 20,
      outputTokens: 10,
    })
  })

  it("writes in step 9 after 3 searches and 5 reads, one a step, failures too", async () => {
    script(
      step([search("a")]),
      step([search("fails")]),
      step([search("c")]),
      ...["d", "e", "fails", "g", "h"].map((q) => step([read(q)])),
      write()
    )
    await send()
    expect(sent()).toHaveLength(9)
    expect(rows().map((r) => `${r[0]} ${r[1]} ${r[2]}`)).toEqual([
      "1 search ok",
      "2 search failed",
      "3 search ok",
      "4 page ok",
      "5 page ok",
      "6 page failed",
      "7 page ok",
      "8 page ok",
      "9 write ok",
    ])
  })

  it("records what each lookup asked, however it ended", async () => {
    script(
      step([search("tides"), search("fails")]),
      step([read("asked late")], { pieces: [question("Why?")] })
    )
    await send()
    expect(queries()).toEqual([
      ["tides", "ok", null],
      ["fails", "failed", "status"],
      ["asked late", "refused", "turn_over"],
    ])
  })

  it.each(["stop", "restart", "throws"] as const)(
    "has the address of a read that a %s leaves unfinished",
    async (how) => {
      holding.add("slow")
      script(step([read("slow"), ...(how === "throws" ? [search(how)] : [])]))
      say(deps, "l1", { id: "m-unfinished", text: "hello" })
      if (how !== "throws") {
        await vi.waitFor(() => expect(asked).toHaveLength(1))
        if (how === "restart") failOrphans(db, new Set(), 99)
        else stop(deps, "l1", turns()[0].id)
      }
      await vi.waitFor(() => expect(queries()[0]?.[1]).toBe("failed"))
      expect(queries()[0][0]).toBe("slow")
      if (how === "restart") stop(deps, "l1", turns()[0].id)
    }
  )

  it("gives the lookups of one step one step number", async () => {
    script(
      step([search("a"), search("b")]),
      step(["c", "d", "e", "f", "g", "h"].map(read)),
      write()
    )
    await send()
    expect(rows().map((r) => r[0])).toEqual([1, 1, 2, 2, 2, 2, 2, 2, 3])
    expect(outputsIn(sent()[2])).toEqual(
      [..."abcdefgh"].map((q) => `found ${q}`)
    )
  })

  it("sends a 10th step with `page` only, and no 11th", async () => {
    script(...Array.from({ length: 12 }, (_, i) => step([search(`${i}`)])))
    await send()
    const all = sent().slice(0, 10)
    expect(all.slice(0, 9).map((r) => r.tool_choice)).toEqual(
      Array(9).fill("required")
    )
    expect(all[9].tool_choice).toEqual({ type: "function", name: "page" })
    expect(all[9].tools.map((x) => x.name)).toEqual(["page"])
    expect(developerIn(all[9])).toContain(LAST_STEP_LINE)
    expect(developerIn(all[8])).not.toContain(LAST_STEP_LINE)
    // The turn has no question and no close, so Plato asks again: a new turn.
    expect(turns()[0]).toMatchObject({ state: "done" })
    expect(rows().filter((r) => r[0] === 10)).toEqual([
      [10, "search", "refused", "turn_over"],
    ])
    expect(sent()[10].tools.map((x) => x.name)).toEqual(["page"])
    expect(asked).toHaveLength(9)
  })

  it("starts the next turn, and a turn after a failed one, at step 1", async () => {
    script(
      step([search("a")]),
      step([search("b")]),
      step([search("c")]),
      { status: 503 },
      step([search("d")]),
      write()
    )
    await send()
    expect(turns()[0].state).toBe("failed")
    await send()
    expect(rows().map((r) => r[0])).toEqual([1, 2, 3, 1, 2])
  })

  it("counts a turn of 10 steps as one message", async () => {
    script(
      step([search("a"), search("b")]),
      ...Array.from({ length: 8 }, (_, i) => step([read(`${i}`)])),
      write()
    )
    await send()
    expect(sent()).toHaveLength(10)
    expect(
      db
        .select()
        .from(entry)
        .all()
        .filter((e) => e.who === "learner")
    ).toHaveLength(1)
  })

  it("saves the pieces of two steps, each at output_index 0", async () => {
    script(step([search("a")], { pieces: [text("one")] }), write())
    await send()
    expect(texts()).toEqual(["one", "And you?"])
    expect(turns()[0]).toMatchObject({ state: "done" })
    // Each step's arguments are kept apart, and no other tool's among them.
    expect(
      turns()[0]
        .output!.split("\n")
        .map((l) => JSON.parse(l))
    ).toEqual([{ pieces: [text("one")] }, { pieces: [question("And you?")] }])
  })

  it("reads no piece from another tool's arguments", async () => {
    const leak = { q: "a", pieces: [text("leak")], close: true }
    script(step([{ name: "search", arguments: leak }]), write())
    await send()
    expect(texts()).toEqual(["And you?"])
    expect(db.select().from(lesson).all()[0].closedAt).toBeNull()
  })

  it("fails a turn whose second step starts again after it saved a piece", async () => {
    const respond = chatgpt.respond.bind(chatgpt)
    let n = 0
    deps.connection = Object.assign(Object.create(chatgpt), {
      respond: (...[id, request, opts]: Parameters<typeof respond>) => {
        const second = ++n === 2
        return respond(id, request, {
          ...opts,
          onEvent: (event) => {
            opts!.onEvent!(event)
            if (second && event.type === "response.output_item.done")
              opts!.onEvent!({ type: "response.created" })
          },
        })
      },
    }) as ChatGPTConnection
    script(step([search("a")]), write())
    await send()
    expect(texts()).toEqual(["And you?"])
    expect(turns()[0]).toMatchObject({
      state: "failed",
      reason: "The stream started again after a piece was saved",
    })
  })

  it("does not fail a second step that starts again before it saved a piece", async () => {
    const respond = chatgpt.respond.bind(chatgpt)
    let n = 0
    deps.connection = Object.assign(Object.create(chatgpt), {
      respond: (...[id, request, opts]: Parameters<typeof respond>) => {
        const second = ++n === 2
        return respond(id, request, {
          ...opts,
          onEvent: (event) => {
            opts!.onEvent!(event)
            if (second && event.type === "response.created")
              opts!.onEvent!(event)
          },
        })
      },
    }) as ChatGPTConnection
    script(step([search("a")], { pieces: [text("one")] }), write())
    await send()
    expect(texts()).toEqual(["one", "And you?"])
    expect(turns()[0]).toMatchObject({ state: "done" })
  })

  it("ends at a step with only `page`", async () => {
    script({ tutor: { pieces: [text("a")] } }, write())
    await send()
    expect(turns()).toHaveLength(2)
    expect(rows()).toHaveLength(2)
    expect(rows().map((r) => r[0])).toEqual([1, 1])
  })

  it.each([
    ["a question", { pieces: [question("Why?")] }, true],
    ["a close", { pieces: [text("Bye.")], close: true }, true],
    ["neither", { pieces: [text("Wait.")] }, false],
  ] as const)(
    "runs a lookup asked for beside %s only when the turn goes on",
    async (_, page, over) => {
      script(step([search("a")], page as unknown as TutorScript), write())
      await send()
      expect(asked).toEqual(over ? [] : ["search a"])
      expect(sent()).toHaveLength(over ? 1 : 2)
      expect(rows()[0]).toEqual(
        over ? [1, "search", "refused", "turn_over"] : [1, "search", "ok", null]
      )
    }
  )

  it("tells the next step why a piece was refused, and no later turn", async () => {
    script(step([search("a")], { pieces: [{ type: "evil" }] }), write())
    await send()
    expect(outputsIn(sent()[1])[0]).toMatch(/^Not saved: /)
    expect(turns()[0].refused).toBe("[]")
  })

  it("says Saved for a step whose pieces were all taken", async () => {
    script(step([search("a")], { pieces: [text("ok")] }), write())
    await send()
    expect(outputsIn(sent()[1])[0]).toBe("Saved.")
  })

  it("keeps a refusal no step was told of for the next turn", async () => {
    script(step([search("a")], { pieces: [{ type: "evil" }] }), {
      status: 503,
    })
    await send()
    expect(JSON.parse(turns()[0].refused!)).toHaveLength(1)
  })

  it.each([
    ["a missing field", { q: 1 }],
    ["text that is not JSON", "{not json"],
  ])("asks again for %s, and goes on", async (_, args) => {
    script(step([{ name: "search", arguments: args }]), write())
    await send()
    expect(rows()[0]).toEqual([1, "search", "refused", "bad_arguments"])
    expect(outputsIn(sent()[1])).toEqual([BAD_ARGUMENTS])
    expect(turns()[0].state).toBe("done")
  })

  it("answers a call of no tool of Plato's in the next step", async () => {
    script(step([{ name: "shell", arguments: {} }, search("a")]), write())
    await send()
    expect(outputsIn(sent()[1])).toEqual([NO_SUCH_TOOL, "found a"])
  })

  it("ends a step with only an unknown call as a step with no lookup", async () => {
    script(step([{ name: "shell", arguments: {} }]), write())
    await send()
    expect(turns()).toHaveLength(2)
    expect(rows()[0]).toEqual([1, "write", "ok", null])
  })

  it("fails the turn when a tool throws, and aborts the others", async () => {
    holding.add("slow")
    script(step([search("slow"), search("throws")]))
    await send()
    expect(turns()[0]).toMatchObject({
      state: "failed",
      failure: "could_not_finish",
    })
    expect(contexts[0].signal.aborted).toBe(true)
    letGo()
    await new Promise((r) => setTimeout(r, 0))
    expect(rows()).toEqual([
      [1, "search", "failed", "failed"],
      [1, "search", "failed", "failed"],
    ])
  })

  it("tells the learner what a lookup's own error says", async () => {
    deps.lookups = [
      {
        ...standIn("search", "search"),
        run: async () => {
          throw new ProviderError("usage_limit", emptyDiagnostics())
        },
      },
    ]
    script(step([search("a")]))
    await send()
    expect(turns()[0]).toMatchObject({
      state: "failed",
      failure: failureOf(new ProviderError("usage_limit", emptyDiagnostics())),
    })
    expect(turns()[0].failure).not.toBe("could_not_finish")
  })

  it.each(["parse", "run"] as const)(
    "stops the others when a lookup's %s throws at once",
    async (part) => {
      const usageLimit = new ProviderError("usage_limit", emptyDiagnostics())
      const fail = () => {
        throw usageLimit
      }
      deps.lookups = [
        standIn("read_page", "page"),
        { ...standIn("search", "search"), [part]: fail },
      ]
      holding.add("slow")
      script(step([read("slow"), search("a")]))
      await send()
      expect(turns()[0]).toMatchObject({
        state: "failed",
        failure: failureOf(usageLimit),
      })
      expect(contexts[0].signal.aborted).toBe(true)
    }
  )

  it("runs at most 8 at once, and Stop starts none of the rest", async () => {
    const qs = [..."123456789"]
    qs.forEach((q) => holding.add(q))
    script(step(qs.map(read)))
    say(deps, "l1", { id: "m-stop0001", text: "hello" })
    await vi.waitFor(() => expect(asked).toHaveLength(8))
    await new Promise((r) => setTimeout(r, 50))
    expect(asked).toHaveLength(8)
    stop(deps, "l1", turns()[0].id)
    await idle()
    letGo()
    await new Promise((r) => setTimeout(r, 20))
    expect(asked).toHaveLength(8)
    expect(turns()[0]).toMatchObject({ state: "stopped", inputTokens: 10 })
    expect(rows()).toEqual(Array(8).fill([1, "page", "failed", "stopped"]))
  })

  it("starts the ninth when one of the eight ends", async () => {
    const qs = [..."123456789"]
    qs.forEach((q) => holding.add(q))
    script(step(qs.map(read)), write())
    say(deps, "l1", { id: "m-ninth001", text: "hello" })
    await vi.waitFor(() => expect(asked).toHaveLength(8))
    holding.delete("1")
    held.get("1")!.forEach((r) => r())
    await vi.waitFor(() => expect(asked).toHaveLength(9))
  })

  it("does not count a lookup's time as the model's silence", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.stubEnv("PLATO_TUTOR_SILENCE_MS", "150")
    holding.add("slow")
    script(step([read("slow")]), write())
    say(deps, "l1", { id: "m-quiet001", text: "hello" })
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 400))
    letGo()
    await idle()
    expect(turns()[0].state).toBe("done")
  })

  it("marks a lookup left open by a stopped server", async () => {
    holding.add("slow")
    script(step([read("slow")]))
    say(deps, "l1", { id: "m-restart1", text: "hello" })
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    failOrphans(db, new Set(), 99)
    expect(rows()).toEqual([[1, "page", "failed", "restart"]])
    stop(deps, "l1", turns()[0].id)
  })

  it("writes nothing for a lookup that ends after its subject was deleted", async () => {
    const log = vi.spyOn(console, "error")
    holding.add("secret-query")
    script(step([read("secret-query")]))
    say(deps, "l1", { id: "m-delete01", text: "hello" })
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await deleteSubject(deps, "s1").cleaned
    letGo()
    await new Promise((r) => setTimeout(r, 20))
    expect(rows()).toEqual([])
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /secret-query|record could not be written/
    )
    expect(sent()).toHaveLength(1)
  })
})

describe("reading the model list (D5)", () => {
  it("stops at once on Stop", async () => {
    let signal: AbortSignal | undefined
    deps.connection = Object.assign(Object.create(chatgpt), {
      models: (_: string, opts: { signal: AbortSignal }) => {
        signal = opts.signal
        return new Promise((_, reject) =>
          opts.signal.addEventListener("abort", () =>
            reject(opts.signal.reason)
          )
        )
      },
    }) as ChatGPTConnection
    say(deps, "l1", { id: "m-models01", text: "hello" })
    await vi.waitFor(() => expect(signal).toBeDefined())
    stop(deps, "l1", turns()[0].id)
    await idle()
    expect(turns()[0].state).toBe("stopped")
    expect(sent()).toHaveLength(0)
  })

  it("is `not_eligible` when it is empty", async () => {
    fake.models = []
    await send()
    expect(turns()[0]).toMatchObject({
      state: "failed",
      failure: failureOf(new ProviderError("not_eligible", emptyDiagnostics())),
    })
    expect(sent()).toHaveLength(0)
  })
})

describe("the record of an aborted turn", () => {
  it("takes no write, and does while the turn runs", () => {
    db.insert(turn)
      .values({ id: "t1", lessonId: "l1", seq: 1, startedAt: 1 })
      .run()
    const abort = new AbortController()
    const record = recordOf({ db, turnId: "t1", signal: abort.signal }, () => 2)
    const id = record.add({ step: 1, kind: "page" })
    expect(id).not.toBeNull()
    abort.abort()
    record.end(id, { outcome: "ok" })
    expect(record.add({ step: 1, kind: "search" })).toBeNull()
    expect(rows()).toEqual([[1, "page", null, null]])
  })
})

describe("a reasoning item the plan refuses", () => {
  it.each(["this", "another"])(
    "is dropped, the step sent again, and none put in later (%s copy's error)",
    async (copy) => {
      if (copy === "another") fromOtherCopy()
      script(
        step([search("a")], { reasoning: true }),
        { status: 400 },
        step([search("b")], { reasoning: true }),
        write()
      )
      await send()
      const kinds = sent().map(
        (r) => r.input.filter((i) => i.type === "reasoning").length
      )
      expect(kinds).toEqual([0, 1, 0, 0])
      expect(turns()[0].state).toBe("done")
    }
  )

  it("is not sent again for a 400 with no reasoning item", async () => {
    script(step([search("a")]), { status: 400 }, write())
    await send()
    expect(sent()).toHaveLength(2)
    expect(turns()[0].state).toBe("failed")
  })
})

describe("room in the input", () => {
  const hook = (n: number) => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.stubEnv("PLATO_TUTOR_INPUT_LIMIT", String(n))
  }
  const bytesSent = (r: Sent) => Buffer.byteLength(JSON.stringify(r.input))
  const reads = () =>
    rows()
      .filter((r) => r[1] === "page")
      .map((r) => r[2])

  it("gives an answer shorter than the line that would replace it", async () => {
    hook(1)
    script(step([{ name: "search", arguments: { q: 1 } }, read("a")]), write())
    answers.set("a", "ok")
    await send()
    expect(outputsIn(sent()[1])).toEqual([BAD_ARGUMENTS, "ok"])
    expect(reads()).toEqual(["ok"])
  })

  it("gives, in the order asked, those that fit", async () => {
    answers.set("big", "x".repeat(6000))
    answers.set("small", "y".repeat(100))
    hook(3000)
    script(step([read("big"), read("small")]), write())
    await send()
    expect(reads()).toEqual(["refused_room", "ok"])
    expect(outputsIn(sent()[1])).toEqual([NO_ROOM, "y".repeat(100)])
    expect(developerIn(sent()[1])).toContain("read_page")
    expect(turns()[0].state).toBe("done")
  })

  it("counts bytes, not characters", async () => {
    answers.set("rare", "𠜎".repeat(1000)) // 2,000 UTF-16 units, 4,000 bytes
    hook(3500)
    script(step([read("rare")]), write())
    await send()
    expect(reads()).toEqual(["refused_room"])
  })

  it.each([
    [2000, "refused_room"],
    [10, "ok"],
  ])(
    "counts what the last step reported (%i tokens in)",
    async (input, outcome) => {
      answers.set("small", "y".repeat(500))
      hook(2200)
      script(step([read("small")], { usage: { input, output: 5 } }), write())
      await send()
      expect(reads()).toEqual([outcome])
      if (outcome === "ok") expect(bytesSent(sent()[1])).toBeGreaterThan(500)
    }
  )

  it("uses the model's window less the room, and a hook above it leaves that", async () => {
    fake.models = [
      {
        slug: "gpt-small",
        display_name: "Small",
        visibility: "list",
        context_window: 32_000 + 1000,
      } as (typeof fake.models)[number],
    ]
    answers.set("big", "x".repeat(2000))
    hook(100_000)
    script(step([read("big")]), write())
    await send()
    expect(reads()).toEqual(["refused_room"])
  })

  describe.each([
    ["PLATO_TUTOR_INPUT_LIMIT", inputLimit, inputLimitProblem],
    ["PLATO_TUTOR_USAGE_CAP", usageCap, usageCapProblem],
  ] as const)("%s", (name, hookOf, problemOf) => {
    it("is read only under test hooks, a whole number", () => {
      expect(hookOf({ [name]: "5", PLATO_TEST_HOOKS: "1" })).toBe(5)
      expect(hookOf({ [name]: "5" })).toBeNull()
      expect(hookOf({ [name]: "5", PLATO_TEST_HOOKS: "0" })).toBeNull()
      expect(hookOf({ [name]: "5.5", PLATO_TEST_HOOKS: "1" })).toBeNull()
    })

    it.each([
      [
        "set without the test hooks",
        { [name]: "5" },
        "without PLATO_TEST_HOOKS",
      ],
      [
        "set with them off",
        { [name]: "5", PLATO_TEST_HOOKS: "0" },
        "without PLATO_TEST_HOOKS",
      ],
      [
        "not a whole number",
        { [name]: "0", PLATO_TEST_HOOKS: "1" },
        "whole number of tokens",
      ],
    ])("stops Plato's start when %s", (_, env, words) => {
      expect(problemOf(env)).toContain(words)
      expect(startupProblems(env).join("\n")).toContain(name)
    })

    it("lets Plato start when unset or good", () => {
      expect(problemOf({})).toBeNull()
      expect(problemOf({ [name]: "5", PLATO_TEST_HOOKS: "1" })).toBeNull()
    })
  })
})

describe("the usage cap (SC-004)", () => {
  const cap = (n: number) => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.stubEnv("PLATO_TUTOR_USAGE_CAP", String(n))
  }

  it("stops the lesson before a step whose input would pass it", async () => {
    cap(60_000)
    script(
      step([search("a")], { usage: { input: 59_990, output: 5 } }),
      write()
    )
    await send()
    expect(sent()).toHaveLength(1)
    expect(turns()[0]).toMatchObject({
      state: "stopped",
      inputTokens: 59_990,
    })
  })

  it("counts the running turn's earlier steps", async () => {
    cap(60_000)
    const usage = { input: 25_000, output: 5 }
    script(
      step([search("a")], { usage }),
      step([search("b")], { usage }),
      write()
    )
    await send()
    expect(sent()).toHaveLength(2)
    expect(turns()[0].state).toBe("stopped")
  })

  it("counts the lesson's ended turns", async () => {
    cap(60_000)
    script(write({ usage: { input: 59_000, output: 5 } }), write())
    await send()
    await send()
    expect(sent()).toHaveLength(1)
    expect(turns()[1].state).toBe("stopped")
  })

  it("counts nothing for a step refused outright", async () => {
    fromOtherCopy()
    deps.lookups = []
    cap(60_000)
    script({ status: 503 }, write())
    await send()
    cap(Math.round(Buffer.byteLength(JSON.stringify(sent()[0])) * 1.5))
    await send()
    expect(sent()).toHaveLength(2)
    expect(turns()[1].state).toBe("done")
  })

  it("counts a step cut off before it reported its usage", async () => {
    deps.lookups = []
    cap(60_000)
    script({ streamError: "server_error" }, write())
    await send()
    const counted = turns()[0]
    expect(counted.state).toBe("failed")
    // The next step alone fits this cap, as the test above shows; with the
    // cut-off one it does not.
    const one = Buffer.byteLength(JSON.stringify(sent()[0]))
    cap(Math.round(one * 1.5))
    await send()
    expect(sent()).toHaveLength(1)
    expect(turns()[1].state).toBe("stopped")
  })
})

describe("no trace leaves the process (D19)", () => {
  it("installs no exporter of OpenAI's", () => {
    const lock = readFileSync("package-lock.json", "utf8")
    expect(lock).toContain('"node_modules/@openai/agents-core"')
    expect(lock).not.toContain("@openai/agents-openai")
  })

  it("records none for a turn with a lookup, and would without the setting", async () => {
    const { setTracingDisabled } = await import("@openai/agents-core")
    // Tracing is off under a test runner by itself: turn it on, so that only
    // Plato's own setting can keep the turn untraced.
    setTracingDisabled(false)
    const spans: unknown[] = []
    addTraceProcessor({
      onTraceStart: async (x) => void spans.push(x),
      onTraceEnd: async () => {},
      onSpanStart: async (x) => void spans.push(x),
      onSpanEnd: async () => {},
      shutdown: async () => {},
      forceFlush: async () => {},
    })
    script(step([search("a")]), write())
    await send()
    expect(asked).toEqual(["search a"])
    expect(spans).toEqual([])
    const agent = new Agent({
      name: "control",
      model: {
        getResponse: async () => ({
          usage: new Usage(),
          output: [
            {
              type: "message",
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text: "" }],
            },
          ],
        }),
        async *getStreamedResponse() {},
      },
    })
    await new Runner({ tracingDisabled: false }).run(agent, "x")
    expect(spans.length).toBeGreaterThan(0)
    setTracingDisabled(true)
  })
})
