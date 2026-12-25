import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT, type TutorScript } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import type { Db } from "@/lib/db/client"
import { chatgptRegistration, entry, lesson, turn } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { here, retry, say, start, stop } from "./actions"
import { failureOf, idle, type CallDeps } from "./call"
import { PIECE_SCHEMAS } from "./pieces"
import { silenceMs, silenceProblem, SILENCE_MS } from "./silence"
import { readState } from "../teacher/lessons"
import { dump, seedV2 } from "./seed"
import { tick } from "../teacher/worker"

// A lesson's turn against the scripted tutor of the fake provider, with the
// real connection (v2 T001; plan: A turn, Failures; decisions D5–D10, D13, D14).

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection
let deps: CallDeps
let registrationId: string

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-tutor-"))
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
  registrationId = r.registrationId
  deps = { db, connection: chatgpt, now: () => Date.now(), prepare: false }
  seedV2(db, {
    subjects: [
      {
        id: "s1",
        name: "Istio",
        points: [
          { id: "p1", text: "What a proxy does" },
          { id: "p2", text: "Rules" },
        ],
        lessons: [{ id: "l1", number: 1, started: true }],
      },
    ],
  })
})

afterEach(async () => {
  await idle()
  vi.unstubAllEnvs()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

const say1 = (id: string, text = "hello") => say(deps, "l1", { id, text })
const text = (s: string, extra: object = {}) => ({
  type: "text",
  text: s,
  ...extra,
})
const question = (s: string) => ({ type: "question", text: s })
const tutor = (s: TutorScript) => ({ tutor: s })
const entries = () =>
  db
    .select()
    .from(entry)
    .all()
    .map((e) => ({
      who: e.who,
      kind: e.kind,
      body: JSON.parse(e.body) as Record<string, unknown>,
    }))
const tutorTexts = () =>
  entries()
    .filter((e) => e.who === "tutor")
    .map((e) => e.body.text)
const turns = () => db.select().from(turn).all()
const calls = () => fake.requestsTo("/v1/responses").length
const lessonRow = () => db.select().from(lesson).all()[0]
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe("a turn", () => {
  it("saves each piece as it is complete, before the next is ready (SC-002)", async () => {
    fake.respondWith(
      tutor({ pieces: [text("one"), question("two?")], holdMs: 300 })
    )
    say1("m-0000001")
    // The first piece is complete after its second chunk (2 holds), the second 2 holds later.
    await vi.waitFor(() => expect(tutorTexts()).toEqual(["one"]), {
      timeout: 1500,
    })
    expect(readState(db, "l1")).toMatchObject({ writing: true })
    await idle()
    expect(tutorTexts()).toEqual(["one", "two?"])
    expect(turns()[0]).toMatchObject({ state: "done" })
    expect(turns()[0].firstPieceMs).toBeGreaterThanOrEqual(500)
  })

  it("sends the definition of each piece in the page tool (D151)", async () => {
    fake.respondWith(tutor({ pieces: [question("one?")] }))
    say1("m-0000003")
    await idle()
    const sent = fake.requestsTo("/v1/responses")[0].body as unknown as {
      tools: { parameters: unknown }[]
    }
    const items = (
      sent.tools[0].parameters as {
        properties: { pieces: { items: { anyOf: unknown } } }
      }
    ).properties.pieces.items.anyOf
    expect(items).toEqual(JSON.parse(JSON.stringify(PIECE_SCHEMAS)))
  })

  it("counts the first word from the short text before an outline, not from the outline (D151)", async () => {
    fake.respondWith(
      tutor({
        pieces: [
          text("Here is the plan."),
          {
            type: "outline",
            points: ["What a proxy does", "Rules"],
            left_out: "Nothing else",
            minutes: 30,
          },
          question("Does it look right?"),
        ],
        holdMs: 300,
      })
    )
    say1("m-0000002")
    await idle()
    const [row] = turns()
    expect(row).toMatchObject({ state: "done", refused: "[]" })
    expect(tutorTexts()).toContain("Here is the plan.")
    // The text is whole after 2 holds; the outline needs 2 more.
    expect(row.firstPieceMs).toBeGreaterThanOrEqual(500)
    expect(row.firstPieceMs).toBeLessThan(
      (row.endedAt as number) - (row.startedAt as number) - 400
    )
  })

  it("ends at the question and drops what follows it, unchecked", async () => {
    fake.respondWith(
      tutor({
        pieces: [text("a"), question("q?"), text("after"), { type: "evil" }],
      })
    )
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["a", "q?"])
    expect(JSON.parse(turns()[0].refused!)).toEqual([])
    expect(calls()).toBe(1)
  })

  it("asks the tutor to go on at most twice without a question", async () => {
    fake.respondWith(
      tutor({ pieces: [text("1")] }),
      tutor({ pieces: [text("2")] }),
      tutor({ pieces: [text("3")] }),
      tutor({ pieces: [text("4")] })
    )
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["1", "2", "3"])
    expect(calls()).toBe(3)
    expect(turns().map((x) => x.state)).toEqual(["done", "done", "done"])
  })

  it("does not ask to go on after a close", async () => {
    fake.respondWith(tutor({ pieces: [text("bye")], close: true }))
    say1("m-0000001")
    await idle()
    expect(calls()).toBe(1)
    expect(lessonRow().closedAt).not.toBeNull()
  })

  it("refuses pieces that are not on the list, keeps the learner's words, and tells the tutor next time", async () => {
    fake.respondWith(
      tutor({
        pieces: [
          { type: "edit", entry: 1, text: "changed" },
          { type: "delete", entry: 1 },
          text("fine", { point: "nope" }),
          question("ok?"),
        ],
      }),
      tutor({ pieces: [question("again?")] })
    )
    say1("m-0000001", "my own words")
    await idle()
    expect(entries()).toEqual([
      { who: "learner", kind: "text", body: { text: "my own words" } },
      { who: "tutor", kind: "question", body: { text: "ok?" } },
    ])
    expect(JSON.parse(turns()[0].refused!)).toHaveLength(3)
    say1("m-0000002", "next")
    await idle()
    const second = JSON.stringify(
      fake.requestsTo("/v1/responses")[1].body!.input
    )
    expect(second).toContain("Plato refused 3 piece(s)")
    expect(second).toContain("not in the subject")
  })

  it("sends the page as history: the learner's words, then the call with its pieces", async () => {
    fake.respondWith(
      tutor({ pieces: [question("first?")] }),
      tutor({ pieces: [question("second?")] })
    )
    say1("m-0000001", "teach me")
    await idle()
    say1("m-0000002", "an answer")
    await idle()
    const input = fake.requestsTo("/v1/responses")[1].body!.input as Record<
      string,
      unknown
    >[]
    // After the instruction file and the parts of T004 (all developer messages).
    const history = input.filter((i) => i.role !== "developer")
    expect(history.map((i) => i.type + ":" + (i.role ?? i.name ?? ""))).toEqual(
      [
        "message:user",
        "function_call:page",
        "function_call_output:",
        "message:user",
      ]
    )
    expect(JSON.stringify(history[1])).toContain("first?")
  })

  it('gives the tutor an answer, a question, "I don\'t get it" and "go on" as written (SC-002)', async () => {
    const said = ["It is 42", "Why is it 42?", "I don't get it", "go on"]
    for (const [i, words] of said.entries()) {
      fake.respondWith(tutor({ pieces: [question(`q${i}?`)] }))
      say1(`m-000000${i}`, words)
      await idle()
    }
    const last = fake.requestsTo("/v1/responses")[3].body!.input as {
      role?: string
      content?: { text: string }[]
    }[]
    expect(
      last.filter((i) => i.role === "user").map((i) => i.content![0].text)
    ).toEqual(said)
  })

  it("takes the pieces from the finished call when the provider sent no deltas", async () => {
    fake.respondWith(tutor({ pieces: [question("late?")], noDeltas: true }))
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["late?"])
  })

  it("marks taught only a point some piece is about", async () => {
    fake.respondWith(
      tutor({
        pieces: [text("about p1", { point: "p1" }), question("q?")],
        taught: ["p1", "p2", "zzz"],
      })
    )
    say1("m-0000001")
    await idle()
    expect(JSON.parse(turns()[0].taught!)).toEqual(["p1"])
  })
})

describe("Stop", () => {
  it("ends the call at once, keeps the finished pieces, and what is written next is answered", async () => {
    fake.respondWith(
      tutor({ pieces: [text("kept"), text("never")], holdMs: 200 }),
      tutor({ pieces: [question("after stop?")] })
    )
    say1("m-0000001")
    await vi.waitFor(() => expect(tutorTexts()).toEqual(["kept"]), {
      timeout: 1500,
    })
    const id = readState(db, "l1")!.callId!
    stop(deps, "l1", id)
    await idle()
    expect(tutorTexts()).toEqual(["kept"])
    expect(turns()[0]).toMatchObject({ state: "stopped", failure: null })
    expect(readState(db, "l1")).toMatchObject({ writing: false, failure: null })
    say1("m-0000002", "go on")
    await idle()
    expect(tutorTexts()).toEqual(["kept", "after stop?"])
    expect(
      JSON.stringify(fake.requestsTo("/v1/responses")[1].body!.input)
    ).toContain("stopped you after these pieces")
  })

  // v2.1 FR-009 / SC-007: a turn holds a whole point, so it can be long.
  // Eight text pieces of 2 x 250 ms each, then the question.
  const longTurn = () =>
    tutor({
      pieces: [
        ...Array.from({ length: 8 }, (_, i) => text(`piece ${i + 1}`)),
        question("Any questions about this?"),
      ],
      holdMs: 250,
    })

  it("a long turn shows its first piece before the second is ready, and ends within 1 s of Stop with the finished pieces kept (v2.1 SC-007)", async () => {
    fake.respondWith(longTurn())
    say1("m-0000001")
    await vi.waitFor(() => expect(tutorTexts()).toEqual(["piece 1"]), {
      timeout: 1500,
    })
    expect(readState(db, "l1")).toMatchObject({ writing: true })
    await vi.waitFor(
      () => expect(tutorTexts().length).toBeGreaterThanOrEqual(3),
      {
        timeout: 3000,
      }
    )
    const kept = tutorTexts().length
    const id = readState(db, "l1")!.callId!
    const at = Date.now()
    stop(deps, "l1", id)
    await idle()
    expect(Date.now() - at).toBeLessThan(1000)
    expect(turns()[0]).toMatchObject({ state: "stopped", failure: null })
    // Everything finished before Stop stays; at most the piece in flight too.
    const after = tutorTexts()
    expect(after.length).toBeGreaterThanOrEqual(kept)
    expect(after.length).toBeLessThan(9)
    expect(after).toEqual(
      Array.from({ length: after.length }, (_, i) => `piece ${i + 1}`)
    )
  })

  it("a long turn that is left alone saves all eight pieces and ends at its one question (v2.1 SC-007)", async () => {
    fake.respondWith(longTurn())
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toHaveLength(9)
    expect(tutorTexts().at(-1)).toBe("Any questions about this?")
    expect(turns()[0]).toMatchObject({ state: "done" })
    expect(calls()).toBe(1)
  })

  it("a late Stop, naming a call that is not running, does nothing", async () => {
    fake.respondWith(
      tutor({ pieces: [question("one?")] }),
      tutor({ pieces: [text("two"), text("three")], holdMs: 200 })
    )
    say1("m-0000001")
    await idle()
    const old = turns()[0].id
    say1("m-0000002")
    await vi.waitFor(() => expect(readState(db, "l1")!.writing).toBe(true))
    stop(deps, "l1", old)
    await idle()
    expect(turns()[1].state).toBe("done")
    expect(tutorTexts()).toEqual(
      ["one?", "two", "three"].slice(0, 1).concat(["two", "three"])
    )
  })
})

describe("Stop that comes as the call finishes (D10)", () => {
  it("ends the turn as stopped and starts no follow-up", async () => {
    // Texts only: without Stop the tutor would be asked to go on.
    fake.respondWith(
      tutor({ pieces: [text("one")] }),
      tutor({ pieces: [text("two")] })
    )
    const respond = chatgpt.respond.bind(chatgpt)
    chatgpt.respond = (async (...args: Parameters<typeof respond>) => {
      const done = await respond(...args)
      stop(deps, "l1", turns()[0].id) // lands after the last chunk
      return done
    }) as typeof chatgpt.respond
    say1("m-0000001")
    await idle()
    expect(turns().map((r) => r.state)).toEqual(["stopped"])
    expect(calls()).toBe(1)
  })
})

describe("the arguments of one response (plan: A turn)", () => {
  type Ev = { type: string; [k: string]: unknown }
  /** The connection gives these events, then these output items. */
  const feed = (events: Ev[], output: object[] = []) => {
    chatgpt.respond = (async (
      _registration: string,
      _request: unknown,
      opts: { onEvent?: (e: Ev) => void }
    ) => {
      for (const e of events) opts.onEvent?.(e)
      return { output, usage: {} }
    }) as unknown as typeof chatgpt.respond
  }
  const created = { type: "response.created" }
  const args = (delta: string, output_index = 0) => ({
    type: "response.function_call_arguments.delta",
    output_index,
    delta,
  })
  const page = (o: object) => JSON.stringify(o)

  it("asks for one page call at a time", async () => {
    const seen: Record<string, unknown>[] = []
    chatgpt.respond = (async (_r: string, request: Record<string, unknown>) => {
      seen.push(request)
      return { output: [], usage: {} }
    }) as unknown as typeof chatgpt.respond
    say1("m-0000001")
    await idle()
    expect(seen[0].parallel_tool_calls).toBe(false)
  })

  it("keeps taught and close of each of two page calls in one response", async () => {
    feed([
      created,
      args(
        page({ pieces: [text("a proxy", { point: "p1" })], taught: ["p1"] })
      ),
      args(
        page({
          pieces: [text("bye", { point: "p2" })],
          taught: ["p2"],
          close: true,
        }),
        1
      ),
    ])
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["a proxy", "bye"])
    expect(JSON.parse(turns()[0].taught!)).toEqual(["p1", "p2"])
    expect(lessonRow().closedAt).not.toBeNull()
    expect(turns()).toHaveLength(1)
  })

  it("starts over when the request is sent again before any piece was saved", async () => {
    feed([
      created,
      args('{"pieces":[{"type":"te'),
      created,
      args(page({ pieces: [text("one"), question("two?")] })),
    ])
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["one", "two?"])
    expect(turns().map((r) => r.state)).toEqual(["done"])
    expect(calls()).toBe(0)
  })

  it("forgets what the first stream refused when the request starts over", async () => {
    feed([
      created,
      args('{"pieces":[{"type":"nope"},{"type":"te'),
      created,
      args(page({ pieces: [question("two?")] })),
    ])
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["two?"])
    expect(JSON.parse(turns()[0].refused!)).toEqual([])
  })

  it("reads the whole call from the response when no argument came, whatever comes before it", async () => {
    feed(
      [created],
      [
        { type: "reasoning" },
        {
          type: "function_call",
          name: "page",
          arguments: page({ pieces: [text("one"), question("two?")] }),
        },
      ]
    )
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["one", "two?"])
  })

  it("does not read the response's call again when the arguments came by stream, whatever its place", async () => {
    // No question, so a second reading would save the pieces again (D7).
    const full = page({ pieces: [text("one"), text("bye")], close: true })
    feed(
      [created, args(full, 1)],
      [{ type: "function_call", name: "page", arguments: full }]
    )
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["one", "bye"])
  })

  it("fails the turn when the request is sent again after a piece was saved, and Try again goes on", async () => {
    feed([
      created,
      args('{"pieces":[' + JSON.stringify(text("one")) + ","),
      created,
      args(page({ pieces: [text("one"), question("two?")] })),
    ])
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["one"])
    expect(turns()[0]).toMatchObject({
      state: "failed",
      failure: "could_not_finish",
    })
    expect(readState(db, "l1")!.failure).toBe("could_not_finish")
    const failed = turns()[0].id
    fake.respondWith(tutor({ pieces: [question("go on?")] }))
    chatgpt.respond = ChatGPTConnection.prototype.respond.bind(chatgpt)
    retry(deps, "l1", failed)
    await idle()
    expect(tutorTexts()).toEqual(["one", "go on?"])
  })
})

describe("saying twice (D9)", () => {
  it("saves a message sent twice with one id once, also while the tutor writes", async () => {
    fake.respondWith(tutor({ pieces: [question("q?")], holdMs: 150 }))
    const a = say1("m-0000001", "once")
    expect(a.status).toBe(200)
    expect(readState(db, "l1")!.writing).toBe(true)
    const b = say1("m-0000001", "once")
    expect(b).toMatchObject({
      status: 200,
      body: { duplicate: true, id: a.body.id },
    })
    await idle()
    say1("m-0000001", "once")
    expect(entries().filter((e) => e.who === "learner")).toHaveLength(1)
    expect(calls()).toBe(1)
  })

  it("answers a message sent again after the lesson ended as a duplicate, not 409", async () => {
    fake.respondWith(tutor({ pieces: [question("q?")] }))
    const a = say1("m-0000001", "once")
    await idle()
    db.update(lesson).set({ endedAt: 1 }).where(eq(lesson.id, "l1")).run()
    expect(say1("m-0000001", "once")).toMatchObject({
      status: 200,
      body: { duplicate: true, id: a.body.id },
    })
    expect(say1("m-0000002", "new").status).toBe(409)
  })

  it("refuses a different message while the tutor writes, and sent again once it is over it is new", async () => {
    fake.respondWith(
      tutor({ pieces: [question("q?")], holdMs: 100 }),
      tutor({ pieces: [question("r?")] })
    )
    say1("m-0000001")
    const busy = say1("m-0000002", "too soon")
    expect(busy.status).toBe(409)
    expect(entries().filter((e) => e.who === "learner")).toHaveLength(1)
    await idle()
    expect(say1("m-0000002", "too soon").status).toBe(200)
    await idle()
    expect(entries().filter((e) => e.who === "learner")).toHaveLength(2)
    expect(calls()).toBe(2)
  })

  it("two requests with one id at once make one entry and one call", async () => {
    fake.respondWith(tutor({ pieces: [question("q?")] }))
    const [a, b] = await Promise.all([
      Promise.resolve().then(() => say1("m-0000001")),
      Promise.resolve().then(() => say1("m-0000001")),
    ])
    expect([a.status, b.status]).toEqual([200, 200])
    await idle()
    expect(entries().filter((e) => e.who === "learner")).toHaveLength(1)
    expect(calls()).toBe(1)
  })

  it("refuses an empty message and a bad id without saving", () => {
    expect(say1("m-0000001", "  　").status).toBe(400)
    expect(say1("x", "hi").status).toBe(400)
    expect(entries()).toEqual([])
  })
})

describe("failures (SC-005)", () => {
  const cases: [string, string, string][] = [
    ["the limit", "subscription_sharing_usage_limit_exceeded", "usage_limit"],
    [
      "ChatGPT refusing",
      "subscription_sharing_user_not_eligible",
      "cannot_use",
    ],
    ["another failure", "something_else", "could_not_finish"],
  ]
  for (const [name, code, failure] of cases)
    it(`${name} in a lesson keeps the page, makes no call in 5 minutes, and Try again goes on`, async () => {
      let at = 1_000_000
      deps = { ...deps, now: () => at }
      fake.respondWith(
        tutor({
          pieces: [text("kept"), text("lost")],
          failAfter: { pieces: 1, code },
        })
      )
      say1("m-0000001")
      await idle()
      const s = readState(db, "l1")!
      expect(s).toMatchObject({ writing: false, failure })
      expect(tutorTexts()).toEqual(["kept"])
      const before = calls()
      for (let i = 0; i < 6; i++) {
        at += 60_000
        tick(deps)
      }
      await sleep(50)
      expect(calls()).toBe(before)
      // ChatGPT accepts the account again (the learner's Check again).
      db.update(chatgptRegistration)
        .set({ state: "ready" })
        .where(eq(chatgptRegistration.id, registrationId))
        .run()
      // The same wait beside one that does call: Try again.
      fake.respondWith(tutor({ pieces: [question("back?")] }))
      retry(deps, "l1", s.callId)
      await idle()
      expect(calls()).toBe(before + 1)
      expect(tutorTexts()).toEqual(["kept", "back?"])
    })

  it("shows the limit's line, makes no call, and Try again calls once and clears the limit", async () => {
    fake.respondWith({
      streamError: "subscription_sharing_usage_limit_exceeded",
    })
    say1("m-0000001")
    await idle()
    const failed = readState(db, "l1")!
    expect(failed).toMatchObject({ writing: false, failure: "usage_limit" })
    expect(failed.callId).toBe(turns()[0].id)
    expect(
      db.select().from(chatgptRegistration).all()[0].usageLimitedAt
    ).not.toBeNull()
    const before = calls()
    // A stale Try again clears nothing and calls nothing.
    retry(deps, "l1", "not-the-call")
    await idle()
    expect(calls()).toBe(before)
    expect(
      db.select().from(chatgptRegistration).all()[0].usageLimitedAt
    ).not.toBeNull()
    fake.respondWith(tutor({ pieces: [question("back?")] }))
    retry(deps, "l1", failed.callId)
    retry(deps, "l1", failed.callId)
    await idle()
    expect(calls()).toBe(before + 1)
    expect(tutorTexts()).toEqual(["back?"])
    expect(
      db.select().from(chatgptRegistration).all()[0].usageLimitedAt
    ).toBeNull()
    expect(readState(db, "l1")).toMatchObject({ failure: null })
  })

  it("a refused say and a repeated say clear no limit", async () => {
    fake.respondWith({
      streamError: "subscription_sharing_usage_limit_exceeded",
    })
    say1("m-0000001")
    await idle()
    const stamp = () =>
      db.select().from(chatgptRegistration).all()[0].usageLimitedAt
    expect(stamp()).not.toBeNull()
    expect(say1("m-0000001").body.duplicate).toBe(true)
    expect(stamp()).not.toBeNull()
    expect(say(deps, "l1", { id: "m-0000009", text: " " }).status).toBe(400)
    expect(stamp()).not.toBeNull()
    // Sending something new does clear it, and makes a call that now works.
    fake.respondWith(tutor({ pieces: [question("works?")] }))
    say1("m-0000002", "new")
    await idle()
    expect(stamp()).toBeNull()
    expect(tutorTexts()).toEqual(["works?"])
  })

  it("makes a call again once the fake has reported a limit and works again", async () => {
    fake.accounts.values().next().value!.usageLimited = true
    say1("m-0000001")
    await idle()
    expect(readState(db, "l1")!.failure).toBe("usage_limit")
    fake.accounts.values().next().value!.usageLimited = false
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    say1("m-0000002", "again")
    await idle()
    expect(tutorTexts()).toEqual(["ok?"])
  })

  it("not connected: Plato says it cannot use ChatGPT, makes no call in 5 minutes, and Try again goes on once it is connected", async () => {
    let at = 1_000_000
    deps = { ...deps, now: () => at }
    await chatgpt.disconnect()
    say1("m-0000001")
    await idle()
    const s = readState(db, "l1")!
    expect(s).toMatchObject({ writing: false, failure: "cannot_use" })
    expect(calls()).toBe(0)
    for (let i = 0; i < 6; i++) {
      at += 60_000
      tick(deps)
    }
    await sleep(50)
    expect(calls()).toBe(0)
    // Connected again, as in `beforeEach`.
    const { url } = chatgpt.beginAuthorization({
      redirectUri: callbackUri(1455),
    })
    const r = await chatgpt.completeAuthorization(
      new URL(await fake.authorize(url)).searchParams
    )
    expect(r.outcome).toBe("connected")
    fake.respondWith(tutor({ pieces: [question("back?")] }))
    retry(deps, "l1", s.callId)
    await idle()
    expect(calls()).toBe(1)
    expect(tutorTexts()).toEqual(["back?"])
  })
})

describe("what a failure is called (D14, SC-005)", () => {
  // Next's standalone build holds one copy of each error class per entry, so
  // `instanceof` can be false for an error that is one: the name and the
  // fields say what it is.
  const plain = (name: string, fields: Record<string, unknown>) =>
    Object.assign(new Error(name), { name }, fields)

  it("reads a connection error of another copy of the class by its name and reason", () => {
    for (const reason of [
      "not_connected",
      "different_account",
      "plan_usage_off",
    ])
      expect(failureOf(plain("ConnectionUnavailable", { reason }))).toBe(
        "cannot_use"
      )
    expect(
      failureOf(plain("ConnectionUnavailable", { reason: "usage_limit" }))
    ).toBe("usage_limit")
    expect(
      failureOf(plain("ConnectionUnavailable", { reason: "not_eligible" }))
    ).toBe("cannot_use")
  })

  it("reads a provider error of another copy by its name and kind", () => {
    expect(failureOf(plain("ProviderError", { kind: "usage_limit" }))).toBe(
      "usage_limit"
    )
    expect(failureOf(plain("ProviderError", { kind: "not_eligible" }))).toBe(
      "cannot_use"
    )
    expect(failureOf(plain("ProviderError", { kind: "failed" }))).toBe(
      "could_not_finish"
    )
  })

  it("an error of the same name without the field, or any other error, could not finish", () => {
    expect(failureOf(plain("ConnectionUnavailable", {}))).toBe(
      "could_not_finish"
    )
    expect(failureOf(new Error("boom"))).toBe("could_not_finish")
  })
})

describe("a call that sends nothing (D8)", () => {
  it("is 90 s without the test switch, and the switch is ignored without test hooks", () => {
    expect(SILENCE_MS).toBe(90_000)
    expect(silenceMs({})).toBe(90_000)
    expect(silenceMs({ PLATO_TUTOR_SILENCE_MS: "300" })).toBe(90_000)
    expect(
      silenceMs({ PLATO_TEST_HOOKS: "0", PLATO_TUTOR_SILENCE_MS: "300" })
    ).toBe(90_000)
    expect(
      silenceMs({ PLATO_TEST_HOOKS: "1", PLATO_TUTOR_SILENCE_MS: "300" })
    ).toBe(300)
    expect(
      silenceMs({ PLATO_TEST_HOOKS: "1", PLATO_TUTOR_SILENCE_MS: "x" })
    ).toBe(90_000)
  })

  it("is refused at start-up without test hooks, and when it is not a number", () => {
    expect(silenceProblem({})).toBeNull()
    expect(silenceProblem({ PLATO_TUTOR_SILENCE_MS: "300" })).toMatch(
      /PLATO_TEST_HOOKS/
    )
    expect(
      silenceProblem({ PLATO_TEST_HOOKS: "0", PLATO_TUTOR_SILENCE_MS: "300" })
    ).toMatch(/PLATO_TEST_HOOKS/)
    expect(
      silenceProblem({ PLATO_TEST_HOOKS: "1", PLATO_TUTOR_SILENCE_MS: "300" })
    ).toBeNull()
    for (const bad of ["0", "-5", "1.5", "x", "1e3"])
      expect(
        silenceProblem({ PLATO_TEST_HOOKS: "1", PLATO_TUTOR_SILENCE_MS: bad })
      ).toMatch(/whole number/)
  })

  it("fails after the limit with its line, but goes on at 90% of it", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.stubEnv("PLATO_TUTOR_SILENCE_MS", "1000")
    // Its first piece comes at 90% of the limit (2 holds of 450 ms).
    fake.respondWith(tutor({ pieces: [question("slow?")], holdMs: 450 }))
    say1("m-0000001")
    await idle()
    expect(tutorTexts()).toEqual(["slow?"])
    expect(turns()[0].state).toBe("done")
    // At 110% it has failed.
    fake.respondWith(tutor({ pieces: [question("slower?")], holdMs: 1100 }))
    say1("m-0000002")
    await idle()
    expect(turns()[1]).toMatchObject({
      state: "failed",
      failure: "could_not_finish",
      reason: "silent",
    })
    expect(tutorTexts()).toEqual(["slow?"])
    expect(readState(db, "l1")).toMatchObject({ failure: "could_not_finish" })
  })

  it("counts any event as sign of life, so a call that keeps sending is not cut", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.stubEnv("PLATO_TUTOR_SILENCE_MS", "400")
    fake.respondWith(
      tutor({
        pieces: [text("a"), text("b"), text("c"), question("d?")],
        holdMs: 150,
      })
    )
    say1("m-0000001")
    await idle()
    expect(turns()[0].state).toBe("done")
    expect(tutorTexts()).toEqual(["a", "b", "c", "d?"])
  })
})

describe("the worker and a restart (D13)", () => {
  it("marks a call left running by a dead process failed, as could_not_finish, and calls nothing", () => {
    seedV2(db, {
      subjects: [
        {
          id: "s2",
          lessons: [
            {
              id: "l2",
              number: 1,
              started: true,
              turns: [{ id: "t-dead", state: "running" }],
            },
          ],
        },
      ],
    })
    deps = { ...deps, now: () => 5_000_000 }
    expect(tick(deps)).toEqual({ repaired: 1 })
    expect(tick(deps)).toEqual({ repaired: 0 })
    expect(
      db.select().from(turn).where(eq(turn.id, "t-dead")).get()
    ).toMatchObject({
      state: "failed",
      failure: "could_not_finish",
      reason: "restart",
      endedAt: 5_000_000,
    })
    expect(readState(db, "l2")).toMatchObject({
      writing: false,
      failure: "could_not_finish",
      callId: "t-dead",
    })
    expect(calls()).toBe(0)
  })

  it("leaves a call this process is running alone", async () => {
    fake.respondWith(tutor({ pieces: [question("q?")], holdMs: 200 }))
    say1("m-0000001")
    expect(tick(deps)).toEqual({ repaired: 0 })
    await idle()
    expect(turns()[0].state).toBe("done")
  })
})

describe("start, here and a hooks-free database", () => {
  it("Start on a prepared lesson makes one call, pressed twice", async () => {
    seedV2(db, {
      subjects: [{ id: "s3", lessons: [{ id: "l3", number: 1 }] }],
    })
    fake.respondWith(tutor({ pieces: [question("ready?")] }))
    start(deps, "l3")
    start(deps, "l3")
    await idle()
    expect(calls()).toBe(1)
    // A prepared lesson does not take a message before it is started.
    seedV2(db, { subjects: [{ id: "s4", lessons: [{ id: "l4", number: 1 }] }] })
    expect(say(deps, "l4", { id: "m-0000001", text: "hi" }).status).toBe(409)
  })

  it("here adds the time since the last sign when it is 40 s or less", () => {
    let at = 1_000_000
    deps = { ...deps, now: () => at }
    here(deps, "l1")
    at += 20_000
    here(deps, "l1")
    expect(lessonRow().hereMs).toBe(20_000)
    at += 41_000
    here(deps, "l1")
    expect(lessonRow().hereMs).toBe(20_000)
    expect(dump(db).lesson).toHaveLength(1)
  })
})
