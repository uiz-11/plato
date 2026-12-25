import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import type { Db } from "@/lib/db/client"
import { lesson, point, source } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { afterIdle, kickAfter, retryPrepare } from "./after"
import { idle, type CallDeps } from "./call"
import { buildRequest } from "./context"
import { citesOf, parseMaterial } from "./material"
import { PREPARE_TOKEN_CAP } from "./prepare"
import { say, start } from "./actions"
import { dump, seedV2, type Seed } from "./seed"
import { tick as look } from "@/lib/teacher/worker"
import { tick } from "@/test/old-look"

// Preparing a lesson (v2 T007; plan: Preparing; decisions D113 to D128), with
// the scripted provider, pages of the test's own and a clock of its own.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection
let deps: CallDeps
let clock = 0
let fetched: string[] = []
const MIN = 60_000
const DAY = 24 * 60 * MIN

const PAGES: Record<string, string> = {
  "https://docs.test/a":
    "A proxy sits between two programs and passes their traffic along. Sidecars run next to each service.",
  "https://docs.test/b":
    "Rules decide where a request goes, and a rule can match on a header or a path.",
}

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-prepare-"))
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
  clock = Date.parse("2026-12-18T12:00:00Z")
  fetched = []
  deps = {
    db,
    connection: chatgpt,
    now: () => clock,
    afterTickMs: 20,
    fetchPage: async (url: string) => {
      fetched.push(url)
      const text = PAGES[url]
      if (text === undefined) throw new Error("no such page")
      return {
        url,
        status: 200,
        contentType: "text/html",
        text,
        truncated: false,
      }
    },
  }
})

afterEach(async () => {
  await idle()
  await afterIdle()
  vi.unstubAllEnvs()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

const requests = () => fake.requestsTo("/v1/responses")
const json = (o: object, usage?: { input: number; output: number }) => ({
  text: JSON.stringify(o),
  ...(usage ? { usage } : {}),
})
const search = (...urls: string[]) =>
  json({ pages: urls.map((url) => ({ url, title: `Title of ${url}` })) })

/** A subject with 4 points and a first lesson that is agreed, started and not prepared. */
function subjectSeed(extra: Partial<Seed["subjects"][0]> = {}): Seed {
  return {
    subjects: [
      {
        id: "s1",
        name: "Istio",
        minutes: 10,
        points: [
          { id: "p1", text: "What a proxy is" },
          { id: "p2", text: "Routing rules" },
          { id: "p3", text: "Identity" },
          { id: "p4", text: "Observability" },
        ],
        lessons: [{ id: "l1", number: 1, started: true, prepared: false }],
        ...extra,
      },
    ],
  }
}
const seed = (s: Seed) => seedV2(db, s, clock)
const row = (id = "l1") =>
  db.select().from(lesson).where(eq(lesson.id, id)).get()!
const run = async () => {
  kickAfter(deps)
  await afterIdle()
}

describe("v3's look (v3 D121)", () => {
  it("asks nobody for a lesson that waits to be prepared, and changes no row", async () => {
    seed(subjectSeed())
    fake.respondWith(
      search("https://docs.test/a"),
      json({ facts: [], cautions: [] })
    )
    const before = dump(db)
    for (let i = 0; i < 3; i++) {
      look(deps)
      await afterIdle()
    }
    expect(dump(db)).toEqual(before)
    expect(requests()).toHaveLength(0)
    // The same row makes the old look ask.
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(2)
  })
})

describe("preparing from a search", () => {
  it("searches, reads the pages, keeps the facts whose quote is on their page, and keeps the passages with the subject", async () => {
    seed(subjectSeed())
    fake.respondWith(
      search("https://docs.test/a", "https://docs.test/b"),
      json({
        facts: [
          {
            point: "p1",
            text: "A proxy passes traffic between programs.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
          {
            point: "p1",
            text: "Not on the page.",
            page: "Page 1",
            quote: "A proxy is always written in Rust",
          },
          {
            point: "p2",
            text: "A rule can match a header.",
            page: "Page 2",
            quote: "a rule can match on a header or a path",
          },
          {
            point: "p9",
            text: "Not asked.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
        ],
        cautions: ["The pages do not cover the control plane."],
      })
    )
    await run()
    expect(requests()).toHaveLength(2)
    // The search call carries web search; the reading does not.
    expect(JSON.stringify(requests()[0].body)).toContain("web_search")
    expect(JSON.stringify(requests()[1].body)).not.toContain("web_search")
    const l = row()
    expect(l.preparedAt).toBe(clock)
    expect(l.prepareFailure).toBeNull()
    const m = parseMaterial(l.material)!
    expect(m.facts.map((f) => [f.id, f.point])).toEqual([
      ["f1", "p1"],
      ["f2", "p2"],
    ])
    expect(m.cautions).toEqual(["The pages do not cover the control plane."])
    const sources = db.select().from(source).all()
    expect(sources).toHaveLength(2)
    expect(
      JSON.parse(sources.find((s) => s.url.endsWith("/a"))!.passages!)
    ).toEqual(["A proxy sits between two programs"])
    // Numbers are made as the page is drawn, from 1, in the order of the facts.
    const cites = citesOf(db, "l1")
    expect(cites.f1).toMatchObject({
      n: 1,
      site: "docs.test",
      passage: "A proxy sits between two programs",
    })
    expect(cites.f2.n).toBe(2)
  })

  it("the prepared material is what the tutor is given, and an id of a fact is not a number", async () => {
    seed(subjectSeed())
    fake.respondWith(
      search("https://docs.test/a"),
      json({
        facts: [
          {
            point: "p1",
            text: "A proxy passes traffic.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
        ],
        cautions: [],
      })
    )
    await run()
    const texts = JSON.stringify(buildRequest(db, "l1", "2026-12-18").input)
    expect(texts).toContain("f1 (What a proxy is): A proxy passes traffic.")
  })

  it("two facts of one page have one number, and the numbers go by the order of the facts", async () => {
    seed(subjectSeed())
    fake.respondWith(
      search("https://docs.test/a", "https://docs.test/b"),
      json({
        facts: [
          {
            point: "p2",
            text: "B first.",
            page: "Page 2",
            quote: "Rules decide where a request goes",
          },
          {
            point: "p1",
            text: "A second.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
          {
            point: "p1",
            text: "A third.",
            page: "Page 1",
            quote: "Sidecars run next to each service",
          },
        ],
        cautions: [],
      })
    )
    await run()
    const c = citesOf(db, "l1")
    expect([c.f1.n, c.f2.n, c.f3.n]).toEqual([1, 2, 2])
  })

  it("keeps at most 6 facts for a point", async () => {
    seed(subjectSeed())
    fake.respondWith(
      search("https://docs.test/a"),
      json({
        facts: Array.from({ length: 8 }, (_, i) => ({
          point: "p1",
          text: `Fact ${i + 1}.`,
          page: "Page 1",
          quote: "A proxy sits between two programs",
        })),
        cautions: [],
      })
    )
    await run()
    expect(parseMaterial(row().material)!.facts).toHaveLength(6)
  })

  it("is ready with no material, and not failed, when no quote is on its page; the pages it fetched are not kept", async () => {
    seed(subjectSeed())
    fake.respondWith(
      search("https://docs.test/a"),
      json({
        facts: [
          {
            point: "p1",
            text: "Made up.",
            page: "Page 1",
            quote: "Nothing of the kind is written here",
          },
        ],
        cautions: ["Ignored: no facts."],
      })
    )
    await run()
    expect(row()).toMatchObject({ material: null, prepareFailure: null })
    expect(row().preparedAt).not.toBeNull()
    expect(db.select().from(source).all()).toHaveLength(0)
    expect(
      JSON.stringify(buildRequest(db, "l1", "2026-12-18").input)
    ).toContain("This lesson has no sources")
  })

  it("reads a page as text, not as its HTML: the page's menu and scripts are not what is kept or read", async () => {
    seed(subjectSeed())
    deps = {
      ...deps,
      fetchPage: async (url: string) => ({
        url,
        status: 200,
        contentType: "text/html; charset=utf-8",
        text: "<html><head><script>var menu = 1</script></head><body><nav>Home Docs</nav><p>A proxy sits between two programs.</p></body></html>",
        truncated: false,
      }),
    }
    fake.respondWith(
      search("https://docs.test/a"),
      json({
        facts: [
          {
            point: "p1",
            text: "A proxy passes traffic.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
        ],
        cautions: [],
      })
    )
    await run()
    const kept = db.select().from(source).all()[0]
    expect(kept.text).toContain("A proxy sits between two programs.")
    expect(kept.text).not.toContain("<p>")
    expect(kept.text).not.toContain("var menu")
    expect(JSON.stringify(requests()[1].body)).not.toContain("<script>")
    expect(parseMaterial(row().material)!.facts).toHaveLength(1)
  })

  it("does not fetch a page at a private address", async () => {
    seed(subjectSeed())
    deps = { ...deps, fetchPage: undefined }
    fake.respondWith(search("http://127.0.0.1/secret", "http://localhost/x"))
    await run()
    expect(requests()).toHaveLength(1)
    expect(row()).toMatchObject({ material: null })
    expect(row().preparedAt).not.toBeNull()
    expect(db.select().from(source).all()).toHaveLength(0)
  })

  it("is ready with no material when the account does not offer web search, and the next preparation searches again", async () => {
    seed(subjectSeed())
    fake.respondWith({
      error: "subscription_sharing_unsupported_capability",
      param: "web_search",
    })
    await run()
    expect(row()).toMatchObject({ material: null, prepareFailure: null })
    expect(row().preparedAt).not.toBeNull()
    expect(row().preparePages).toBeNull()
  })
})

describe("preparing from the passages kept", () => {
  const kept = (extra: object = {}) =>
    subjectSeed({
      lessons: [
        { id: "l0", number: 1, ended: true, note: "{}" },
        { id: "l1", number: 2, started: true, prepared: false },
      ],
      ...extra,
    })
  const withPassages = () => {
    seed(kept())
    db.insert(source)
      .values({
        id: "src1",
        subjectId: "s1",
        url: "https://docs.test/a",
        title: "Docs A",
        text: PAGES["https://docs.test/a"],
        passages: JSON.stringify([
          "A proxy sits between two programs",
          "Sidecars run next to each service",
        ]),
        fetchedAt: clock,
      })
      .run()
  }

  it("looks nothing up when every point has a fact from the passages", async () => {
    withPassages()
    fake.respondWith(
      json({
        facts: [
          { point: "p1", text: "From P1.", passage: "P1" },
          { point: "p2", text: "From P2.", passage: "P2" },
          { point: "p3", text: "From P2 again.", passage: "P2" },
        ],
      })
    )
    await run()
    expect(requests()).toHaveLength(1)
    expect(JSON.stringify(requests()[0].body)).not.toContain("web_search")
    expect(fetched).toEqual([])
    const m = parseMaterial(row().material)!
    expect(m.facts).toHaveLength(3)
    expect(citesOf(db, "l1").f1).toMatchObject({ n: 1, title: "Docs A" })
  })

  it("keeps only facts for the next 3 points not taught: a fourth point's fact from the passages is dropped", async () => {
    withPassages()
    fake.respondWith(
      json({
        facts: [
          { point: "p1", text: "One.", passage: "P1" },
          { point: "p2", text: "Two.", passage: "P1" },
          { point: "p3", text: "Three.", passage: "P1" },
          { point: "p4", text: "Four.", passage: "P2" },
        ],
      })
    )
    await run()
    expect(parseMaterial(row().material)!.facts.map((f) => f.point)).toEqual([
      "p1",
      "p2",
      "p3",
    ])
  })

  it("drops a fact that names a passage that was not given, and looks up what is still missing", async () => {
    withPassages()
    fake.respondWith(
      json({
        facts: [
          { point: "p1", text: "From P1.", passage: "P1" },
          { point: "p2", text: "Invented.", passage: "P9" },
        ],
      }),
      search("https://docs.test/b"),
      json({
        facts: [
          {
            point: "p2",
            text: "A rule can match a header.",
            page: "Page 1",
            quote: "a rule can match on a header or a path",
          },
          {
            point: "p3",
            text: "No page says it.",
            page: "Page 1",
            quote: "Identity comes from certificates",
          },
        ],
        cautions: [],
      })
    )
    await run()
    expect(requests()).toHaveLength(3)
    // The search is asked only for the points that lack a fact.
    const ask = JSON.stringify(requests()[1].body)
    expect(ask).toContain("Routing rules")
    expect(ask).not.toContain("What a proxy is")
    expect(parseMaterial(row().material)!.facts.map((f) => f.point)).toEqual([
      "p1",
      "p2",
    ])
  })
})

describe("the lesson to prepare", () => {
  it("makes the next lesson when the note is saved, titled with the first point not taught, and prepares it; a day later still one", async () => {
    seed(
      subjectSeed({
        points: [
          { id: "p1", text: "One", taughtDay: "2026-12-18" },
          { id: "p2", text: "Two" },
          { id: "p3", text: "Three" },
        ],
        lessons: [{ id: "l1", number: 1, ended: true, note: "{}" }],
      })
    )
    fake.respondWith(
      search("https://docs.test/a"),
      json({ facts: [], cautions: [] })
    )
    await run()
    const lessons = db.select().from(lesson).all()
    expect(lessons.map((l) => [l.number, l.title])).toEqual([
      [1, null],
      [2, "Two"],
    ])
    expect(lessons[1].preparedAt).not.toBeNull()
    const calls = requests().length
    clock += DAY
    tick(deps)
    await afterIdle()
    expect(db.select().from(lesson).all()).toHaveLength(2)
    expect(requests()).toHaveLength(calls)
  })

  it("takes the point a lesson broke off in, which was talked about and not marked taught, as the next lesson's title and what it prepares", async () => {
    seed(
      subjectSeed({
        points: [
          { id: "p1", text: "One", taughtDay: "2026-12-10" },
          { id: "p2", text: "Two" },
          { id: "p3", text: "Three" },
        ],
        lessons: [
          {
            id: "l1",
            number: 1,
            started: true,
            ended: true,
            note: "{}",
            turns: [{ id: "t1", state: "done", taught: [] }],
            entries: [
              {
                who: "tutor",
                kind: "question",
                text: "What is two?",
                point: "p2",
                turn: "t1",
              },
              { who: "learner", text: "no idea" },
            ],
          },
        ],
      })
    )
    fake.respondWith(
      search("https://docs.test/a"),
      json({ facts: [], cautions: [] })
    )
    await run()
    const next = db
      .select()
      .from(lesson)
      .all()
      .find((l) => l.number === 2)!
    expect(next.title).toBe("Two")
    expect(next.preparedAt).not.toBeNull()
    expect(
      db
        .select()
        .from(point)
        .all()
        .find((p) => p.id === "p2")!.taughtDay
    ).toBeNull()
    expect(JSON.stringify(requests()[0].body)).toContain("Two")
  })

  it("makes nothing and calls nothing in a day when every point is taught; with one left it is prepared", async () => {
    seed(
      subjectSeed({
        points: [
          { id: "p1", text: "One", taughtDay: "2026-12-17" },
          { id: "p2", text: "Two", taughtDay: "2026-12-18" },
        ],
        lessons: [{ id: "l1", number: 1, ended: true, note: "{}" }],
      })
    )
    for (let i = 0; i < 24; i++) {
      clock += 60 * MIN
      tick(deps)
      await afterIdle()
    }
    expect(requests()).toHaveLength(0)
    expect(db.select().from(lesson).all()).toHaveLength(1)
    // Beside it, the same subject with one point left.
    db.$client
      .prepare("UPDATE point SET taught_day = NULL WHERE id = 'p2'")
      .run()
    fake.respondWith(
      search("https://docs.test/a"),
      json({ facts: [], cautions: [] })
    )
    tick(deps)
    await afterIdle()
    expect(db.select().from(lesson).all()).toHaveLength(2)
    expect(requests()).toHaveLength(2)
  })

  it("does not make a lesson before the note of the last one is saved, and the note comes first", async () => {
    seed(
      subjectSeed({
        lessons: [{ id: "l1", number: 1, ended: true }],
      })
    )
    fake.respondWith({ status: 500 } as never)
    await run()
    // The note failed: no lesson 2 meanwhile.
    expect(db.select().from(lesson).all()).toHaveLength(1)
  })

  it("does not start a lesson that is not prepared yet, and starts it once it is", async () => {
    seed(
      subjectSeed({
        lessons: [{ id: "l1", number: 1, started: false, prepared: false }],
      })
    )
    expect(start(deps, "l1").status).toBe(409)
    expect(row().startedAt).toBeNull()
    db.update(lesson)
      .set({ preparedAt: clock })
      .where(eq(lesson.id, "l1"))
      .run()
    fake.respondWith({ tutor: { pieces: [{ type: "question", text: "ok?" }] } })
    expect(start(deps, "l1").status).toBe(200)
    await idle()
    expect(row().startedAt).not.toBeNull()
  })
})

describe("when preparing is cut off or fails", () => {
  it("does not search or fetch again on a retry: the pages chosen are kept, and so are the fetched ones", async () => {
    seed(subjectSeed())
    fake.respondWith(search("https://docs.test/a"), { status: 500 } as never)
    await run()
    expect(row()).toMatchObject({
      prepareFailure: "could_not_finish",
      preparedAt: null,
    })
    expect(row().preparePages).not.toBeNull()
    fake.respondWith(
      json({
        facts: [
          {
            point: "p1",
            text: "From the page.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
        ],
        cautions: [],
      })
    )
    expect(retryPrepare(deps, "l1")).toBe(true)
    await afterIdle()
    expect(fetched).toEqual(["https://docs.test/a"])
    // The search, the failed reading, the reading again: no second search.
    expect(requests()).toHaveLength(3)
    expect(JSON.stringify(requests()[2].body)).not.toContain("web_search")
    expect(row().preparedAt).not.toBeNull()
  })

  it("a run left marked running is counted and done again, only the preparing; after three it has failed and no fourth call is made", async () => {
    seed(subjectSeed())
    for (let i = 1; i <= 2; i++) {
      db.update(lesson)
        .set({ prepareRunningAt: clock })
        .where(eq(lesson.id, "l1"))
        .run()
      fake.respondWith(
        search("https://docs.test/b"),
        json({ facts: [], cautions: [] })
      )
      db.update(lesson)
        .set({ preparedAt: null, prepareFailure: null, preparePages: null })
        .where(eq(lesson.id, "l1"))
        .run()
      kickAfter(deps)
      await afterIdle()
      expect(row().prepareRuns).toBe(i)
      expect(row().preparedAt).not.toBeNull()
    }
    const calls = requests().length
    db.update(lesson)
      .set({ preparedAt: null, prepareRunningAt: clock })
      .where(eq(lesson.id, "l1"))
      .run()
    kickAfter(deps)
    await afterIdle()
    expect(row()).toMatchObject({
      prepareRuns: 3,
      prepareFailure: "could_not_finish",
      preparedAt: null,
    })
    expect(requests()).toHaveLength(calls)
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(calls)
  })

  it("stops for usage and waits for Try again; the lesson goes on without numbers", async () => {
    seed(subjectSeed())
    fake.respondWith({ error: "subscription_sharing_usage_limit_exceeded" })
    await run()
    expect(row()).toMatchObject({
      prepareFailure: "usage_limit",
      preparedAt: null,
    })
    const calls = requests().length
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(calls)
    expect(
      JSON.stringify(buildRequest(db, "l1", "2026-12-18").input)
    ).toContain("This lesson has no sources")
  })

  it("stops a preparation that has used more than its cap before its next call, and counts what the earlier runs used", async () => {
    seed(subjectSeed())
    fake.respondWith(
      {
        ...search("https://docs.test/a"),
        usage: { input: PREPARE_TOKEN_CAP, output: 1000 },
      },
      json({ facts: [], cautions: [] })
    )
    await run()
    expect(requests()).toHaveLength(1)
    expect(row()).toMatchObject({
      prepareFailure: "could_not_finish",
      preparedAt: null,
    })
    expect(row().prepareTokens).toBe(PREPARE_TOKEN_CAP + 1000)
  })

  it("a preparation stopped by its cap is run again from zero only by the learner's Try again; opening the subject leaves it stopped with no call (D84)", async () => {
    seed(subjectSeed())
    fake.respondWith(
      {
        ...search("https://docs.test/a"),
        usage: { input: PREPARE_TOKEN_CAP, output: 1000 },
      },
      json({ facts: [], cautions: [] })
    )
    await run()
    expect(row().prepareFailure).toBe("could_not_finish")
    const calls = requests().length

    // Opening the subject's page: the job starts over but the cap still holds.
    expect(retryPrepare(deps, "l1")).toBe(true)
    await afterIdle()
    expect(requests()).toHaveLength(calls)
    expect(row()).toMatchObject({
      prepareFailure: "could_not_finish",
      prepareTokens: PREPARE_TOKEN_CAP + 1000,
      preparedAt: null,
    })

    // Try again: the count starts from zero and the preparation is made.
    fake.respondWith(
      search("https://docs.test/a"),
      json({ facts: [], cautions: [] })
    )
    expect(retryPrepare(deps, "l1", { resetCap: true })).toBe(true)
    await afterIdle()
    expect(requests().length).toBeGreaterThan(calls)
    expect(row().preparedAt).not.toBeNull()
    expect(row().prepareTokens).toBeLessThan(PREPARE_TOKEN_CAP)
  })

  it("Try again with the cap reset does nothing to a preparation that has not stopped", () => {
    seed(subjectSeed())
    db.update(lesson)
      .set({ prepareTokens: 1234, prepareFailure: null })
      .where(eq(lesson.id, "l1"))
      .run()
    expect(retryPrepare(deps, "l1", { resetCap: true })).toBe(false)
    expect(row().prepareTokens).toBe(1234)
  })

  it("makes no call when ChatGPT is not connected, and says it cannot be used", async () => {
    seed(subjectSeed())
    deps = {
      ...deps,
      connection: {
        ...chatgpt,
        activeRegistrationId: () => null,
        respond: chatgpt.respond.bind(chatgpt),
        clearUsageLimit: () => {},
      } as unknown as CallDeps["connection"],
    }
    await run()
    expect(row().prepareFailure).toBe("cannot_use")
    expect(requests()).toHaveLength(0)
  })
})

describe("the material and the lesson that is going on", () => {
  it("is told once, with the request to correct, when it arrives after the tutor has spoken; not before, not again", async () => {
    seed(
      subjectSeed({
        lessons: [
          {
            id: "l1",
            number: 1,
            started: true,
            prepared: false,
            entries: [{ who: "tutor", kind: "text", text: "Hello" }],
          },
        ],
      })
    )
    db.update(lesson)
      .set({
        material: JSON.stringify({
          facts: [
            { id: "f1", point: "p1", text: "A fact.", source: "x", passage: 0 },
          ],
          cautions: [],
        }),
        preparedAt: clock,
      })
      .where(eq(lesson.id, "l1"))
      .run()
    const asked = () =>
      JSON.stringify(buildRequest(db, "l1", "2026-12-18").input).includes(
        "arrived while"
      )
    expect(asked()).toBe(true)
    db.update(lesson)
      .set({ materialGiven: true })
      .where(eq(lesson.id, "l1"))
      .run()
    expect(asked()).toBe(false)
  })

  it("a lesson that starts with its material is not asked to correct anything", () => {
    seed(
      subjectSeed({
        lessons: [{ id: "l1", number: 1, started: true, material: "FACT" }],
      })
    )
    expect(
      JSON.stringify(buildRequest(db, "l1", "2026-12-18").input)
    ).not.toContain("arrived while")
  })
})

describe("a lesson that goes on while its material is held (SC-001)", () => {
  it("starts and answers at once with no number, and has the facts, with the request to correct, in the turn after they arrive", async () => {
    seed(subjectSeed())
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const respond = chatgpt.respond.bind(chatgpt)
    deps = {
      ...deps,
      connection: {
        activeRegistrationId: () => chatgpt.activeRegistrationId(),
        clearUsageLimit: (r: string) => chatgpt.clearUsageLimit(r),
        respond: async (
          reg: string,
          req: { tools?: { name?: string }[] },
          opts: never
        ) => {
          // The lesson's own calls go through; the preparing waits (3 minutes).
          if (!req.tools?.some((t) => t.name === "page")) await gate
          return respond(reg, req as never, opts)
        },
      } as unknown as CallDeps["connection"],
    }
    kickAfter(deps)
    fake.respondWith({
      tutor: {
        pieces: [
          { type: "text", text: "First, what is a proxy?" },
          { type: "question", text: "Ever used one?" },
        ],
      },
    })
    say(deps, "l1", { id: "m-0000001", text: "no" })
    await idle()
    const first = requests().filter((r) =>
      JSON.stringify(r.body).includes('"page"')
    )
    expect(first).toHaveLength(1)
    expect(JSON.stringify(first[0].body)).not.toContain("f1 (")
    expect(row().preparedAt).toBeNull()
    // The material arrives.
    fake.respondWith(
      search("https://docs.test/a"),
      json({
        facts: [
          {
            point: "p1",
            text: "A proxy passes traffic.",
            page: "Page 1",
            quote: "A proxy sits between two programs",
          },
        ],
        cautions: [],
      })
    )
    release()
    await afterIdle()
    expect(row().preparedAt).not.toBeNull()
    fake.respondWith({
      tutor: { pieces: [{ type: "question", text: "Now?" }] },
    })
    say(deps, "l1", { id: "m-0000002", text: "yes" })
    await idle()
    const second = JSON.stringify(
      requests()
        .filter((r) => JSON.stringify(r.body).includes('"page"'))
        .at(-1)!.body
    )
    expect(second).toContain("f1 (What a proxy is): A proxy passes traffic.")
    expect(second).toContain("arrived while the lesson was going on")
    // Said once: the turn after that is not asked again.
    fake.respondWith({
      tutor: { pieces: [{ type: "question", text: "Again?" }] },
    })
    say(deps, "l1", { id: "m-0000003", text: "ok" })
    await idle()
    const third = JSON.stringify(
      requests()
        .filter((r) => JSON.stringify(r.body).includes('"page"'))
        .at(-1)!.body
    )
    expect(third).toContain("f1 (What a proxy is)")
    expect(third).not.toContain("arrived while")
  })
})
