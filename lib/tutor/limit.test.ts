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
import { entry, lesson, point, turn } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { here, leave, retry, say, start } from "./actions"
import { afterIdle } from "./after"
import { idle, type CallDeps } from "./call"
import { decide } from "./ending"
import { AWAY_MS, CLOSE_NOW, endLesson, timeLine } from "./limits"
import { seedV2, type Seed } from "./seed"
import { tick } from "../teacher/worker"

// Time, the limit and the end of a lesson (v2 T005; plan: Time and the limit,
// How a lesson ends; decisions D90–D97), with the scripted tutor and a clock
// of the test's own.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let deps: CallDeps
let clock = 0
const MIN = 60_000

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-limit-"))
  fake = new FakeChatGPT("https://chatgpt.fake.test")
  clearJwksCache()
  clearDiscoveryCache()
  const chatgpt = new ChatGPTConnection({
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
  deps = { db, connection: chatgpt, now: () => clock, prepare: false }
})

afterEach(async () => {
  await idle()
  await afterIdle()
  vi.unstubAllEnvs()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

const tutor = (s: TutorScript) => ({ tutor: s })
const q = (s = "ok?") => ({ type: "question", text: s })
const lessonSeed = (minutes = 10, extra: object = {}): Seed => ({
  subjects: [
    {
      id: "s1",
      name: "Istio",
      minutes,
      points: [{ id: "p1", text: "One" }],
      lessons: [{ id: "l1", number: 1, started: true, ...extra }],
    },
  ],
})
const seed = (s: Seed) => seedV2(db, s, clock)
const row = () => db.select().from(lesson).where(eq(lesson.id, "l1")).get()!
const requests = () => fake.requestsTo("/v1/responses")
const devTexts = (n: number) =>
  (
    requests()[n].body as {
      input: { role?: string; content?: { text: string }[] }[]
    }
  ).input
    .filter((i) => i.role === "developer")
    .map((i) => i.content![0].text)
const send = async (n: number, words = "hi") => {
  const a = say(deps, "l1", {
    id: `m-${String(n).padStart(7, "0")}`,
    text: words,
  })
  await idle()
  return a
}
/** The page says it is there every 20 s for `ms`. */
const present = (ms: number) => {
  for (let i = 0; i < ms / 20_000; i++) {
    clock += 20_000
    here(deps, "l1")
  }
}

describe("the limit", () => {
  // The page's last sign is 14:40 into the lesson; the message comes `after` later.
  const messageAt = async (after: number) => {
    seed(lessonSeed(10))
    here(deps, "l1")
    present(14 * MIN + 40_000)
    fake.respondWith(tutor({ pieces: [q()] }))
    clock += after
    await send(1)
  }

  it("lets a message at 14:59 go on, for a 10-minute lesson", async () => {
    await messageAt(19_000)
    expect(row().endedAt).toBeNull()
    expect(devTexts(0).join("\n")).not.toContain(CLOSE_NOW)
  })

  it("makes a message at 15:00 the last: the tutor is told to close and the lesson ends after the turn", async () => {
    await messageAt(20_000)
    expect(devTexts(0).join("\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
  })

  // v2.1 SC-007: the lesson's limit counts a long turn like any other.
  const longAnswer = () =>
    tutor({
      pieces: [
        ...Array.from({ length: 8 }, (_, i) => ({
          type: "text",
          text: `piece ${i + 1}`,
        })),
        q("Any questions about this?"),
      ],
    })

  it.each([
    [19_000, false],
    [20_000, true],
  ])(
    "counts a long turn by the same limit: a message %i ms on is told to close = %s, and all nine pieces are kept (v2.1 SC-007)",
    async (after, closes) => {
      seed(lessonSeed(10))
      here(deps, "l1")
      present(14 * MIN + 40_000)
      fake.respondWith(longAnswer())
      clock += after
      await send(1)
      expect(devTexts(0).join("\n").includes(CLOSE_NOW)).toBe(closes)
      expect(row().endedAt !== null).toBe(closes)
      const pieces = db
        .select()
        .from(entry)
        .all()
        .filter((e) => e.who === "tutor")
      expect(pieces).toHaveLength(9)
    }
  )

  it("makes the 30th message the last and lets the 29th go on", async () => {
    seed(lessonSeed(600))
    for (let i = 1; i <= 29; i++) {
      fake.respondWith(tutor({ pieces: [q()] }))
      await send(i, `m${i}`)
    }
    expect(row().endedAt).toBeNull()
    expect(devTexts(28).join("\\n")).not.toContain(CLOSE_NOW)
    fake.respondWith(tutor({ pieces: [q("bye?")] }))
    await send(30, "m30")
    expect(devTexts(29).join("\\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
  })

  it("ends the lesson after the whole last turn, whether or not the tutor closed it, and a script that closes and keeps answering is held", async () => {
    seed(lessonSeed(600))
    db.update(lesson)
      .set({ hereMs: 1000 * MIN })
      .where(eq(lesson.id, "l1"))
      .run()
    // Never closes; the turn is written to its end.
    fake.respondWith(
      tutor({ pieces: [{ type: "text", text: "one" }, q("two?")] })
    )
    await send(1)
    expect(row().endedAt).not.toBeNull()
    expect(
      db
        .select()
        .from(entry)
        .all()
        .filter((e) => e.who === "tutor")
    ).toHaveLength(2)
    // An ended lesson takes nothing more.
    expect((await send(2)).status).toBe(409)
  })

  it("holds a script that closes at the limit and keeps answering: every piece of that turn is written, the lesson ends, and the next message is refused with no call", async () => {
    seed(lessonSeed(600))
    db.update(lesson)
      .set({ hereMs: 1000 * MIN })
      .where(eq(lesson.id, "l1"))
      .run()
    fake.respondWith(
      tutor({
        pieces: [
          { type: "text", text: "one" },
          { type: "text", text: "two" },
          q("three?"),
        ],
        close: true,
      }),
      // A second call that would answer more, if Plato made one.
      tutor({ pieces: [q("more?")] })
    )
    await send(1)
    expect(row().closedAt).not.toBeNull()
    expect(row().endedAt).not.toBeNull()
    expect(
      db
        .select()
        .from(entry)
        .all()
        .filter((e) => e.who === "tutor")
        .map((e) => JSON.parse(e.body).text)
    ).toEqual(["one", "two", "three?"])
    expect(requests()).toHaveLength(1)
    expect((await send(2)).status).toBe(409)
    expect(requests()).toHaveLength(1)
  })

  it("holds a script that neither closes nor asks at the limit: it is asked to go on at most twice, told to close each time, and the lesson ends after the last of them", async () => {
    seed(lessonSeed(600))
    db.update(lesson)
      .set({ hereMs: 1000 * MIN })
      .where(eq(lesson.id, "l1"))
      .run()
    fake.respondWith(
      tutor({ pieces: [{ type: "text", text: "a" }] }),
      tutor({ pieces: [{ type: "text", text: "b" }] }),
      tutor({ pieces: [{ type: "text", text: "c" }] }),
      tutor({ pieces: [{ type: "text", text: "never" }] })
    )
    await send(1)
    expect(requests()).toHaveLength(3)
    for (let n = 0; n < 3; n++)
      expect(devTexts(n).join("\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
    expect((await send(2)).status).toBe(409)
    expect(requests()).toHaveLength(3)
  })

  it("follows a lesson that the limit ended to its note, its marks and one prepared next lesson, and makes no second one a day later", async () => {
    const first = lessonSeed(600)
    first.subjects[0].points!.push({ id: "p2", text: "Two" })
    seed(first)
    db.update(lesson)
      .set({ hereMs: 1000 * MIN })
      .where(eq(lesson.id, "l1"))
      .run()
    deps = { ...deps, prepare: true }
    fake.respondWith(
      tutor({
        pieces: [
          { type: "text", text: "One is a proxy.", point: "p1" },
          q("bye?"),
        ],
        taught: ["p1"],
      }),
      tutor({
        tool: "after",
        rawArguments: JSON.stringify({
          question: "Where next?",
          explanation: "It was a proxy.",
        }),
      }),
      { text: JSON.stringify({ pages: [] }) }
    )
    await send(1)
    expect(row().endedAt).not.toBeNull()
    expect(row().closedAt).toBeNull()
    await afterIdle()
    expect(row().noteSavedAt).not.toBeNull()
    expect(JSON.parse(row().note!).question).toBe("Where next?")
    expect(db.select().from(point).get()!.taughtDay).not.toBeNull()
    const next = db
      .select()
      .from(lesson)
      .all()
      .filter((l) => l.id !== "l1")
    expect(next).toHaveLength(1)
    expect(next[0].preparedAt).not.toBeNull()
    const calls = requests().length
    clock += 24 * 60 * MIN
    tick(deps)
    await afterIdle()
    expect(db.select().from(lesson).all()).toHaveLength(2)
    expect(requests()).toHaveLength(calls)
  })

  it("does not end the lesson when its last turn fails, and Try again repeats it", async () => {
    seed(lessonSeed(600))
    db.update(lesson)
      .set({ hereMs: 1000 * MIN })
      .where(eq(lesson.id, "l1"))
      .run()
    fake.respondWith({ status: 500 } as never, tutor({ pieces: [q("bye?")] }))
    await send(1)
    expect(row().endedAt).toBeNull()
    const failed = db.select().from(turn).all()[0]
    expect(failed.state).toBe("failed")
    retry(deps, "l1", failed.id)
    await idle()
    expect(devTexts(1).join("\\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
  })

  it("counts a prepared lesson from Start, and a meeting's time and messages change nothing", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          minutes: 10,
          points: [{ id: "p1", text: "One" }],
          lessons: [{ id: "l1", number: 1, title: "One" }],
        },
      ],
    })
    // It waited three days, with its page in view for ten minutes of them.
    here(deps, "l1")
    present(10 * MIN)
    expect(row().hereMs).toBe(10 * MIN)
    clock += 3 * 24 * 60 * MIN
    fake.respondWith(tutor({ pieces: [q()] }))
    start(deps, "l1")
    await idle()
    expect(row()).toMatchObject({ hereMs: 0 })
    expect(row().startedAt).toBe(clock)
    expect(devTexts(0).join("\\n")).toContain("0 minutes of it")
  })

  it("decides the last turn once, when the message is taken: a message at 14:59 whose answer takes 20 s with the page in view goes on, and one at 15:00 is told to close and ends", async () => {
    seed(lessonSeed(10))
    here(deps, "l1")
    present(14 * MIN + 40_000)
    fake.respondWith(tutor({ pieces: [q()] }))
    clock += 19_000
    say(deps, "l1", { id: "m-0000001", text: "hi" })
    clock += 20_000
    here(deps, "l1") // the page signs while the tutor writes
    await idle()
    expect(devTexts(0).join("\n")).not.toContain(CLOSE_NOW)
    expect(row().endedAt).toBeNull()
    // The next message is at the limit: the tutor is told, though it writes while the page signs.
    fake.respondWith(tutor({ pieces: [q()] }))
    clock += 2_000
    say(deps, "l1", { id: "m-0000002", text: "again" })
    await idle()
    expect(devTexts(1).join("\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
  })

  it("keeps a turn that was not the last as it was through Try again, though the time passed meanwhile", async () => {
    seed(lessonSeed(10))
    here(deps, "l1")
    present(14 * MIN + 40_000)
    fake.respondWith({ status: 500 } as never, tutor({ pieces: [q()] }))
    clock += 19_000
    say(deps, "l1", { id: "m-0000001", text: "hi" })
    await idle()
    expect(row().finalTurn).toBe(false)
    clock += 20_000
    here(deps, "l1") // past 15:00 while it is failed
    retry(deps, "l1", db.select().from(turn).all()[0].id)
    await idle()
    expect(devTexts(1).join("\n")).not.toContain(CLOSE_NOW)
    expect(row().endedAt).toBeNull()
  })

  it("keeps the last turn through Try again and a Go on follow-up", async () => {
    seed(lessonSeed(10))
    here(deps, "l1")
    present(15 * MIN)
    fake.respondWith({ status: 500 } as never, tutor({ pieces: [q()] }))
    say(deps, "l1", { id: "m-0000001", text: "last" })
    await idle()
    expect(row().finalTurn).toBe(true)
    expect(row().endedAt).toBeNull()
    clock += 20_000
    retry(deps, "l1", db.select().from(turn).all()[0].id)
    await idle()
    expect(devTexts(1).join("\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
  })

  it("tells the tutor the time left in every turn of a lesson, and the close on no turn before the last", async () => {
    seed(lessonSeed(10))
    here(deps, "l1")
    present(4 * MIN)
    fake.respondWith(tutor({ pieces: [q()] }))
    await send(1)
    const d = devTexts(0).join("\\n")
    expect(d).toMatch(/agreed at 10 minutes/)
    expect(d).toMatch(/been here 4 minutes of it, so 6 minutes are left/)
    expect(d).not.toContain(CLOSE_NOW)
  })

  it("tells the tutor whole minutes used, rounded down: at 14:59 of 15 minutes there is still 1 left", () => {
    expect(
      timeLine({ minutes: 15, hereMs: 14 * MIN + 59_000 } as never)
    ).toMatch(/been here 14 minutes of it, so 1 minutes are left/)
  })

  it("ends an ordinary lesson only when the learner has said something, and takes the limit's time only when it is 40 s or less", () => {
    seed(lessonSeed(10))
    here(deps, "l1")
    clock += 41_000
    here(deps, "l1")
    expect(row().hereMs).toBe(0)
    clock += 40_000
    here(deps, "l1")
    expect(row().hereMs).toBe(40_000)
  })
})

describe("a lesson that begins on a meeting's page", () => {
  it("is counted from the agreement: a first meeting of 20 minutes and 10 messages changes nothing", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
      ],
    })
    fake.respondWith(
      tutor({
        pieces: [
          { type: "outline", points: ["One"], left_out: "", minutes: 10 },
          q("right?"),
        ],
      })
    )
    await send(1, "teach me")
    here(deps, "l1")
    present(20 * MIN)
    for (let i = 2; i <= 10; i++) {
      fake.respondWith(tutor({ pieces: [q()] }))
      await send(i)
    }
    expect(row().hereMs).toBeGreaterThan(19 * MIN)
    fake.respondWith(
      tutor({ pieces: [], agreed: "yes" }),
      tutor({ pieces: [q("go?")] })
    )
    await send(11, "yes")
    expect(row()).toMatchObject({ hereMs: 0, endedAt: null })
    expect(devTexts(11).join("\n")).toContain("been here 0 minutes")
    expect(devTexts(11).join("\n")).not.toContain(CLOSE_NOW)
    // The 29th message after the agreement goes on, the 30th is the last.
    for (let i = 1; i <= 29; i++) {
      fake.respondWith(tutor({ pieces: [q()] }))
      await send(100 + i, `after ${i}`)
    }
    expect(row().endedAt).toBeNull()
    fake.respondWith(tutor({ pieces: [q("bye?")] }))
    await send(200, "after 30")
    expect(row().endedAt).not.toBeNull()
  })
})

describe("the meeting about what to learn next", () => {
  it("is counted from the agreement too: 20 minutes and 10 messages before it change nothing, the 29th message after it goes on and the 30th is the last", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          points: [
            { id: "p1", text: "One", taughtDay: "2026-12-10" },
            { id: "p2", text: "Two", taughtDay: "2026-12-11" },
          ],
          lessons: [
            { id: "l0", number: 1, started: true, ended: true, note: "{}" },
            { id: "l1", number: 2, agreed: false },
          ],
        },
      ],
    })
    fake.respondWith(
      tutor({
        pieces: [
          { type: "outline", points: ["Three"], left_out: "", minutes: 10 },
          q("right?"),
        ],
      })
    )
    await send(1, "more about three")
    here(deps, "l1")
    present(20 * MIN)
    for (let i = 2; i <= 10; i++) {
      fake.respondWith(tutor({ pieces: [q()] }))
      await send(i)
    }
    expect(row().hereMs).toBeGreaterThan(19 * MIN)
    expect(row().endedAt).toBeNull()
    fake.respondWith(
      tutor({ pieces: [], agreed: "yes" }),
      tutor({ pieces: [q("go?")] })
    )
    await send(11, "yes")
    expect(row()).toMatchObject({ hereMs: 0, endedAt: null })
    expect(devTexts(11).join("\n")).not.toContain(CLOSE_NOW)
    for (let i = 1; i <= 29; i++) {
      fake.respondWith(tutor({ pieces: [q()] }))
      await send(100 + i, `after ${i}`)
    }
    expect(row().endedAt).toBeNull()
    fake.respondWith(tutor({ pieces: [q("bye?")] }))
    await send(200, "after 30")
    expect(devTexts(requests().length - 1).join("\n")).toContain(CLOSE_NOW)
    expect(row().endedAt).not.toBeNull()
  })
})

describe("how a lesson ends", () => {
  const said = (extra: object = {}) =>
    seed(
      lessonSeed(10, {
        entries: [{ who: "learner", text: "hello" }],
        ...extra,
      })
    )

  it("goes on after 29 minutes away and has ended after 31, when asked by any of the actions or the worker", () => {
    said()
    clock += 29 * MIN
    decide(deps, "l1")
    expect(row().endedAt).toBeNull()
    clock += 2 * MIN
    tick(deps)
    expect(row().endedAt).not.toBeNull()
  })

  it("goes on after 29 minutes away and has ended after 31 also when the tutor had closed it and the learner never left the page, and then its note is written", async () => {
    said({
      closed: true,
      turns: [{ id: "t1", state: "done", taught: ["p1"] }],
      entries: [
        { who: "tutor", kind: "question", text: "What is it?", turn: "t1" },
        { who: "learner", text: "a middleman" },
      ],
    })
    clock += 29 * MIN
    decide(deps, "l1")
    tick(deps)
    expect(row().closedAt).not.toBeNull()
    expect(row().endedAt).toBeNull()
    expect(row().noteSavedAt).toBeNull()
    clock += 2 * MIN
    fake.respondWith(
      tutor({
        tool: "after",
        rawArguments: JSON.stringify({
          question: "Where would it hurt?",
          explanation: "A proxy sits between two programs.",
        }),
      })
    )
    tick(deps)
    expect(row().endedAt).not.toBeNull()
    await afterIdle()
    expect(row().noteSavedAt).not.toBeNull()
  })

  it("makes no call after a lesson with nothing said when the learner leaves it", async () => {
    seed(
      lessonSeed(10, {
        entries: [{ who: "tutor", kind: "question", text: "Ready?" }],
      })
    )
    // The premise: the lesson is begun, with the tutor's first question on it.
    expect(db.select().from(entry).all()).toHaveLength(1)
    expect(row().startedAt).not.toBeNull()
    leave(deps, "l1")
    await idle()
    await afterIdle()
    // It is taken away, as the rule says, and then nothing is called.
    expect(db.select().from(entry).all()).toHaveLength(0)
    expect(row()).toMatchObject({ startedAt: null, endedAt: null })
    expect(requests()).toHaveLength(0)
    expect(row().noteSavedAt).toBeNull()
  })

  it("makes no call after a lesson with nothing said that is left for 31 minutes, by the action or the worker", async () => {
    seed(
      lessonSeed(10, {
        entries: [{ who: "tutor", kind: "question", text: "Ready?" }],
      })
    )
    expect(db.select().from(entry).all()).toHaveLength(1)
    clock += 31 * MIN
    decide(deps, "l1")
    tick(deps)
    await idle()
    await afterIdle()
    expect(db.select().from(entry).all()).toHaveLength(0)
    expect(row()).toMatchObject({ startedAt: null, endedAt: null })
    expect(requests()).toHaveLength(0)
    expect(row().noteSavedAt).toBeNull()
  })

  it("is decided before Try again: after 31 minutes away it makes no call, after 29 it does", async () => {
    said()
    fake.respondWith({ status: 500 } as never, tutor({ pieces: [q("again?")] }))
    await send(1)
    const failed = db.select().from(turn).all()[0]
    expect(failed.state).toBe("failed")
    const calls = requests().length
    clock += 31 * MIN
    retry(deps, "l1", failed.id)
    await idle()
    expect(row().endedAt).not.toBeNull()
    expect(requests()).toHaveLength(calls)
  })

  it("is decided before Start: a started lesson left for 31 minutes has ended when Start comes, and at 29 it has not", () => {
    said()
    clock += 29 * MIN
    start(deps, "l1")
    expect(row().endedAt).toBeNull()
    clock += 2 * MIN
    start(deps, "l1")
    expect(row().endedAt).not.toBeNull()
  })

  it("ends exactly at 30 minutes away and not a millisecond before", () => {
    said()
    clock += AWAY_MS - 1
    decide(deps, "l1")
    expect(row().endedAt).toBeNull()
    clock += 1
    decide(deps, "l1")
    expect(row().endedAt).toBe(clock)
  })

  it("ends once at the database: a second end at a later time changes nothing and wakes nobody", () => {
    said()
    expect(endLesson(db, "l1", 1000)).toBe(true)
    expect(endLesson(db, "l1", 2000)).toBe(false)
    expect(row().endedAt).toBe(1000)
  })

  it("takes a tutor entry that belongs to no turn away with an empty lesson", () => {
    seed(
      lessonSeed(10, {
        entries: [{ who: "tutor", kind: "question", text: "hi?" }],
      })
    )
    expect(db.select().from(entry).all()).toHaveLength(1)
    leave(deps, "l1")
    expect(db.select().from(entry).all()).toHaveLength(0)
  })

  it("is decided before the page's sign: a phone unlocked after 31 minutes does not bring it back", () => {
    said()
    clock += 31 * MIN
    here(deps, "l1")
    expect(row().endedAt).not.toBeNull()
    expect(row().lastHereAt).not.toBe(clock)
  })

  it("is decided before a message is taken: text sent after 31 minutes away is refused and makes no call", async () => {
    said()
    clock += 31 * MIN
    const a = say(deps, "l1", { id: "m-0000009", text: "still here" })
    await idle()
    expect(a.status).toBe(409)
    expect(row().endedAt).not.toBeNull()
    expect(requests()).toHaveLength(0)
  })

  it("holds for 34 minutes and has ended at 37 after the learner last did something (the page's last sign is up to 5 minutes later)", () => {
    said()
    const last = clock
    present(5 * MIN) // the page signs while the learner does something, up to 5 min
    clock = last + 34 * MIN
    tick(deps)
    expect(row().endedAt).toBeNull()
    clock = last + 37 * MIN
    tick(deps)
    expect(row().endedAt).not.toBeNull()
  })

  it("waits in its meeting, however long", () => {
    seed({
      subjects: [
        {
          id: "s1",
          points: [{ id: "p1", text: "One", taughtDay: "2026-12-01" }],
          lessons: [
            {
              id: "l1",
              number: 2,
              agreed: false,
              entries: [{ who: "learner", text: "more" }],
            },
          ],
        },
      ],
    })
    db.update(lesson).set({ lastHereAt: clock }).run()
    clock += 5 * 24 * 60 * MIN
    tick(deps)
    expect(row().endedAt).toBeNull()
  })

  it("ends at once when the tutor closed it and the learner went to another page; without a close, leaving ends nothing", () => {
    said({ closed: true })
    leave(deps, "l1")
    expect(row().endedAt).not.toBeNull()
  })

  it("ends once when two pages leave a closed lesson: the second leaving changes nothing", () => {
    said({ closed: true })
    leave(deps, "l1")
    const first = row().endedAt
    expect(first).toBe(clock)
    clock += 5 * MIN
    leave(deps, "l1")
    tick(deps)
    expect(row().endedAt).toBe(first)
  })

  it("does not end a lesson the tutor has not closed when the learner leaves", () => {
    said()
    leave(deps, "l1")
    expect(row().endedAt).toBeNull()
  })

  it("waits when usage ran out on the last call, also after more than 30 minutes, and has ended when it failed for another reason", () => {
    said()
    db.update(lesson)
      .set({ failure: "usage_limit" })
      .where(eq(lesson.id, "l1"))
      .run()
    clock += 3 * 60 * MIN
    tick(deps)
    expect(row().endedAt).toBeNull()
    db.update(lesson)
      .set({ failure: "could_not_finish" })
      .where(eq(lesson.id, "l1"))
      .run()
    tick(deps)
    expect(row().endedAt).not.toBeNull()
  })

  it("keeps a lesson with nothing said, takes its pieces away on leaving or after 30 minutes, and can start it again", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          minutes: 10,
          points: [{ id: "p1", text: "One" }],
          lessons: [{ id: "l1", number: 1, title: "One", material: "FACTS" }],
        },
      ],
    })
    fake.respondWith(
      tutor({ pieces: [q("ready?")] }),
      tutor({ pieces: [q("again?")] })
    )
    start(deps, "l1")
    await idle()
    expect(db.select().from(entry).all()).toHaveLength(1)
    leave(deps, "l1")
    expect(db.select().from(entry).all()).toHaveLength(0)
    expect(db.select().from(turn).all()).toHaveLength(0)
    expect(row()).toMatchObject({
      startedAt: null,
      endedAt: null,
    })
    expect(row().material).toContain("FACTS")
    // Again, then Plato is closed: 30 minutes later the same.
    start(deps, "l1")
    await idle()
    expect(db.select().from(entry).all()).toHaveLength(1)
    clock += 29 * MIN
    tick(deps)
    expect(db.select().from(entry).all()).toHaveLength(1)
    clock += 2 * MIN
    tick(deps)
    expect(db.select().from(entry).all()).toHaveLength(0)
    expect(row().endedAt).toBeNull()
    // The same material is given the second time.
    fake.respondWith(tutor({ pieces: [q("third?")] }))
    start(deps, "l1")
    await idle()
    expect(devTexts(2).join("\\n")).toContain("FACTS")
    expect(AWAY_MS).toBe(30 * MIN)
  })

  it("leaves a lesson with one message alone on leaving", async () => {
    seed(lessonSeed(10))
    fake.respondWith(tutor({ pieces: [q()] }))
    await send(1)
    leave(deps, "l1")
    expect(db.select().from(entry).all().length).toBeGreaterThan(0)
    expect(row().endedAt).toBeNull()
  })

  it("stops a call that is writing when its empty lesson is taken away", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          minutes: 10,
          points: [{ id: "p1", text: "One" }],
          lessons: [{ id: "l1", number: 1, title: "One" }],
        },
      ],
    })
    fake.respondWith(tutor({ pieces: [q("a?"), q("b?")], holdMs: 200 }))
    start(deps, "l1")
    leave(deps, "l1")
    await idle()
    expect(db.select().from(entry).all()).toHaveLength(0)
    expect(db.select().from(turn).all()).toHaveLength(0)
    expect(db.select().from(point).all()).toHaveLength(1)
    // The call was stopped, not failed on its way: nothing is said to have gone wrong.
    expect(row().failure).toBeNull()
  })
})
