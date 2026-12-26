import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  ChatGPTConnection,
  ConnectionUnavailable,
} from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT, type TutorScript } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import type { Db } from "@/lib/db/client"
import { entry, lesson, point, subject, tutorMemory } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { afterIdle, kickAfter, retryAfter } from "./after"
import { idle, type CallDeps } from "./call"
import { say, start } from "./actions"
import { applyAfter } from "./note"
import { dump, seedV2, type Seed } from "./seed"
import { tick as look } from "@/lib/teacher/worker"
import { tick } from "@/test/old-look"

// The note, the records and the memory after a lesson (v2 T006; plan: After the
// lesson; decisions D100–D111), with the scripted tutor and a clock of the
// test's own.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection
let deps: CallDeps
let clock = 0
const MIN = 60_000
const DAY = 24 * 60 * MIN

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-after-"))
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
  deps = {
    db,
    connection: chatgpt,
    now: () => clock,
    afterTickMs: 20,
    prepare: false,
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
const afterScript = (args: object, extra: Partial<TutorScript> = {}) => ({
  tutor: { tool: "after", rawArguments: JSON.stringify(args), ...extra },
})
const developerTexts = (n: number) =>
  (
    requests()[n].body as {
      input: { role?: string; content?: { text: string }[] }[]
    }
  ).input
    .filter((i) => i.role === "developer")
    .map((i) => i.content![0].text)
    .join("\n")

/**
 * A subject with a lesson that ended. Entries are numbered 1 to 5:
 * 1 tutor text about p1, 2 tutor diagram, 3 learner, 4 tutor question about p1,
 * 5 learner.
 */
function ended(extra: Partial<Seed> = {}, taught: string[] = ["p1"]): Seed {
  return {
    subjects: [
      {
        id: "s1",
        name: "Hashing",
        minutes: 10,
        points: [
          { id: "p1", text: "A hash is a fingerprint" },
          { id: "p2", text: "Collisions" },
          {
            id: "p3",
            text: "Salt",
            taughtDay: "2026-12-10",
            dueDay: "2026-12-17",
          },
          { id: "p4", text: "Broken off" },
        ],
        lessons: [
          {
            id: "l1",
            number: 1,
            started: true,
            ended: true,
            turns: [{ id: "t1", state: "done", taught }],
            entries: [
              {
                who: "tutor",
                text: "A hash is a fingerprint",
                point: "p1",
                turn: "t1",
              },
              { who: "tutor", kind: "diagram", text: "d", turn: "t1" },
              {
                who: "learner",
                text: "I think a hash is a fingerprint of data",
              },
              {
                who: "tutor",
                kind: "question",
                text: "Why?",
                point: "p1",
                turn: "t1",
              },
              { who: "learner", text: "懂了" },
            ],
          },
        ],
      },
    ],
    ...extra,
  }
}
/** The connection with something done around each call: `during` runs after the answer came and before it is used. */
const around = (during: () => Promise<void> | void, before = 0) => {
  const respond = chatgpt.respond.bind(chatgpt)
  deps = {
    ...deps,
    connection: {
      activeRegistrationId: () => chatgpt.activeRegistrationId(),
      clearUsageLimit: (r: string) => chatgpt.clearUsageLimit(r),
      respond: async (...a: Parameters<typeof respond>) => {
        if (before) await new Promise((r) => setTimeout(r, before))
        const done = await respond(...a)
        await during()
        return done
      },
    } as unknown as CallDeps["connection"],
  }
}
const seed = (s: Seed) => seedV2(db, s, clock)
const row = (id = "l1") =>
  db.select().from(lesson).where(eq(lesson.id, id)).get()!
const pt = (id: string) =>
  db.select().from(point).where(eq(point.id, id)).get()!
const mem = (kind: "learner" | "notes") =>
  db.select().from(tutorMemory).where(eq(tutorMemory.kind, kind)).get()
const run = async () => {
  kickAfter(deps)
  await afterIdle()
}

describe("the note and the records", () => {
  it("saves the note's parts, the marks, the grades and the memory in one go, and drops what is wrong", async () => {
    seed(ended({ memory: { learner: "likes examples", notes: "" } }))
    fake.respondWith(
      afterScript({
        diagram: 2,
        explanation: "You said a hash is a fingerprint of data.",
        stuck: "  ",
        said: [3, 5, 1, 99, 3],
        question: "Where would a fingerprint help you?",
        grades: [
          { point: "p1", grade: "remembered", quote: "懂了" },
          { point: "p2", grade: "remembered", quote: "懂了" },
          { point: "p3", grade: "forgot", quote: "never said this" },
        ],
        memory: {
          learner: { add: ["knows what a hash is"] },
          notes: { add: ["start with a picture"] },
        },
      })
    )
    await run()
    expect(requests()).toHaveLength(1)
    const l = row()
    expect(l.noteSavedAt).toBe(clock)
    expect(JSON.parse(l.note!)).toEqual({
      diagram: 2,
      explanation: "You said a hash is a fingerprint of data.",
      stuck: null,
      said: [3, 5],
      question: "Where would a fingerprint help you?",
    })
    // p1 taught and remembered: due in 2 days. p2 not taught: not marked, its
    // grade dropped. p3's grade quotes words nobody said: dropped.
    expect(pt("p1")).toMatchObject({
      taughtDay: "2026-12-18",
      dueDay: "2026-12-20",
      lastGrade: "remembered",
    })
    expect(pt("p2")).toMatchObject({ taughtDay: null, lastGrade: null })
    expect(pt("p3")).toMatchObject({ dueDay: "2026-12-17", lastGrade: null })
    expect(mem("learner")!.text).toBe("likes examples\nknows what a hash is")
    expect(JSON.parse(mem("learner")!.tutorLines)).toEqual([
      "knows what a hash is",
    ])
    expect(mem("notes")!.text).toBe("start with a picture")
  })

  it("keeps a part that is missing missing, and a question when the tutor sent none", async () => {
    seed(ended())
    fake.respondWith(
      afterScript({ diagram: 1, said: [1, 2], explanation: "", question: "" })
    )
    await run()
    const note = JSON.parse(row().note!)
    expect(note).toMatchObject({
      diagram: null, // entry 1 is not a diagram
      explanation: null,
      stuck: null,
      said: [], // neither is the learner's
    })
    expect(note.question.length).toBeGreaterThan(10)
  })

  it("marks a point taught with no answer to come back the next day with no grade, and not one the lesson broke off in", async () => {
    seed(ended())
    fake.respondWith(afterScript({ question: "q?" }))
    await run()
    expect(pt("p1")).toMatchObject({
      taughtDay: "2026-12-18",
      dueDay: "2026-12-19",
      lastGrade: null,
    })
    expect(pt("p4").taughtDay).toBeNull()
  })

  it("marks nothing before the note is saved: while the call is answered and not yet used, the point is not taught, the grade is empty and the next lesson does not exist; all of it is there when it is saved", async () => {
    seed(ended())
    const during: unknown[] = []
    around(() => {
      during.push({
        taughtDay: pt("p1").taughtDay,
        lastGrade: pt("p1").lastGrade,
        noteSavedAt: row().noteSavedAt,
        lessons: db.select().from(lesson).all().length,
      })
    })
    fake.respondWith(
      afterScript({
        question: "q?",
        grades: [{ point: "p1", grade: "remembered", quote: "fingerprint" }],
      })
    )
    await run()
    expect(during).toEqual([
      { taughtDay: null, lastGrade: null, noteSavedAt: null, lessons: 1 },
    ])
    expect(row().noteSavedAt).not.toBeNull()
    expect(pt("p1").taughtDay).toBe("2026-12-18")
    expect(pt("p1").lastGrade).toBe("remembered")
  })

  it("keeps the grade of a two-character answer, and drops one whose words come before the piece about the point", async () => {
    const s = ended()
    // Move the learner's "I think..." before any tutor piece: entry 3 stays after p1's piece (1),
    // so a grade quoting it is kept; a quote of words said before the piece is not.
    seed(s)
    fake.respondWith(
      afterScript({
        question: "q?",
        grades: [
          { point: "p1", grade: "partly", quote: "fingerprint of data" },
        ],
      })
    )
    await run()
    expect(pt("p1").lastGrade).toBe("partly")
  })

  it("drops a grade whose words nobody said, one of a point not taught even when words and a piece about it are there, and one whose words came before the piece about the point", async () => {
    const s = ended()
    const l = s.subjects[0].lessons![0]
    // Words said before any piece about p5; a piece about p2, which is not taught.
    s.subjects[0].points!.push({ id: "p5", text: "Late point" })
    l.entries!.unshift({ who: "learner", text: "early words" })
    l.entries!.push(
      { who: "tutor", kind: "question", text: "p5?", point: "p5", turn: "t1" },
      { who: "learner", text: "later words" },
      { who: "tutor", kind: "question", text: "p2?", point: "p2", turn: "t1" },
      { who: "learner", text: "about collisions" }
    )
    l.turns![0].taught = ["p1", "p5"]
    seed(s)
    fake.respondWith(
      afterScript({
        question: "q?",
        grades: [
          { point: "p1", grade: "remembered", quote: "never said this" },
          { point: "p5", grade: "remembered", quote: "early words" },
          { point: "p2", grade: "remembered", quote: "about collisions" },
        ],
      })
    )
    await run()
    expect(pt("p1").lastGrade).toBeNull() // taught, but the words are nobody's
    expect(pt("p5")).toMatchObject({ taughtDay: "2026-12-18", lastGrade: null })
    expect(pt("p2")).toMatchObject({ taughtDay: null, lastGrade: null })
    // The same words said after the piece are kept (p5 is made untaught again, as before).
    db.update(lesson).set({ noteSavedAt: null }).run()
    db.update(point)
      .set({ taughtDay: null, dueDay: null, lastGrade: null })
      .where(eq(point.id, "p5"))
      .run()
    fake.respondWith(
      afterScript({
        question: "q?",
        grades: [{ point: "p5", grade: "partly", quote: "later words" }],
      })
    )
    await run()
    expect(pt("p5").lastGrade).toBe("partly")
  })

  it("never saves a note twice, even when asked to", async () => {
    seed(ended())
    fake.respondWith(afterScript({ question: "first?" }))
    await run()
    const first = row().note
    const checked = {
      note: {
        diagram: null,
        explanation: "x",
        stuck: null,
        said: [],
        question: "other?",
      },
      grades: [],
      memory: {
        learner: { add: ["again"], replace: [] },
        notes: { add: [], replace: [] },
      },
    }
    expect(applyAfter(db, "l1", checked, "2026-12-19", clock + 1)).toBe(false)
    expect(row().note).toBe(first)
    expect(mem("learner")!.text).toBe("")
  })

  it("grades a point taught before with the review schedule, and leaves one with no grade as it was", async () => {
    seed(
      ended({}, ["p1", "p3"]) // p3 taught again, with no grade here
    )
    // p3 needs a tutor piece about it, to be graded after it.
    db.$client
      .prepare(
        "INSERT INTO entry (lesson_id, who, kind, body, point_id, created_at) VALUES ('l1','tutor','question','{\"text\":\"salt?\"}','p3',1)"
      )
      .run()
    db.$client
      .prepare(
        "INSERT INTO entry (lesson_id, who, kind, body, created_at) VALUES ('l1','learner','text','{\"text\":\"salt makes hashes differ\"}',1)"
      )
      .run()
    const before = pt("p3")
    fake.respondWith(afterScript({ question: "q?" }))
    await run()
    expect(pt("p3")).toMatchObject({
      taughtDay: before.taughtDay,
      dueDay: before.dueDay,
      intervalDays: before.intervalDays,
    })
    // The same, graded this time: its schedule moves.
    db.update(lesson).set({ noteSavedAt: null }).run()
    fake.respondWith(
      afterScript({
        question: "q?",
        grades: [{ point: "p3", grade: "remembered", quote: "salt makes" }],
      })
    )
    await run()
    expect(pt("p3").lastGrade).toBe("remembered")
    expect(pt("p3").dueDay! > "2026-12-17").toBe(true)
  })

  it("is saved once: the same lesson asked again makes no second call and no second note", async () => {
    seed(ended())
    fake.respondWith(
      afterScript({ question: "q?" }),
      afterScript({ question: "other" })
    )
    await run()
    kickAfter(deps)
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(1)
    expect(JSON.parse(row().note!).question).toBe("q?")
  })
})

describe("v3's look (v3 D121)", () => {
  it("asks nobody for a lesson that waits for its note, and changes no row", async () => {
    seed(ended())
    fake.respondWith(afterScript({ question: "q?" }))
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
    expect(requests()).toHaveLength(1)
  })
})

describe("two subjects", () => {
  it("leave each other as they were: a lesson in one, its end, its note and the next lesson change no row of the other's points, lessons, entries or subject", async () => {
    const s = ended()
    // The first lesson's page also has a piece about the other subject's point
    // and words after it, so only the subject keeps that grade out.
    s.subjects[0].lessons![0].entries!.push(
      {
        who: "tutor",
        kind: "question",
        text: "What are notes?",
        point: "o1",
        turn: "t1",
      },
      { who: "learner", text: "notes are marks" }
    )
    s.subjects.push({
      id: "s2",
      name: "Music",
      leftOut: "theory",
      minutes: 20,
      points: [
        {
          id: "o1",
          text: "Notes",
          taughtDay: "2026-12-10",
          dueDay: "2026-12-17",
          lastGrade: "partly",
          intervalDays: 3,
          lastEventDay: "2026-12-10",
          lessonDay: "2026-12-10",
        },
        { id: "o2", text: "Rhythm" },
      ],
      lessons: [
        {
          id: "m1",
          number: 1,
          started: true,
          ended: true,
          note: '{"question":"Why?"}',
          entries: [{ who: "learner", text: "OTHER-WORDS" }],
        },
        { id: "m2", number: 2, title: "Rhythm", agreed: true },
      ],
    })
    seed(s)
    const of = (id: string) =>
      JSON.stringify({
        subject: db.select().from(subject).where(eq(subject.id, id)).all(),
        points: db.select().from(point).where(eq(point.subjectId, id)).all(),
        lessons: db.select().from(lesson).where(eq(lesson.subjectId, id)).all(),
        entries: db
          .select()
          .from(entry)
          .all()
          .filter((e) =>
            db
              .select()
              .from(lesson)
              .where(eq(lesson.id, e.lessonId))
              .all()
              .some((l) => l.subjectId === id)
          ),
      })
    const before = of("s2")
    // The next lesson of the first subject is made and prepared too.
    deps = { ...deps, prepare: true }
    fake.respondWith(
      afterScript({
        question: "q?",
        grades: [
          { point: "p1", grade: "remembered", quote: "fingerprint" },
          { point: "o1", grade: "forgot", quote: "marks" },
        ],
      }),
      { text: JSON.stringify({ pages: [] }) }
    )
    await run()
    await afterIdle()
    expect(row().noteSavedAt).not.toBeNull()
    expect(
      db.select().from(lesson).where(eq(lesson.subjectId, "s1")).all()
    ).toHaveLength(2)
    expect(of("s2")).toBe(before)
  })
})

describe("what the call is given", () => {
  it("holds the instructions, both texts with their room, the outline, and the entries numbered, the learner's marked; nothing of another subject", async () => {
    const s = ended({ memory: { learner: "L-MARKER", notes: "N-MARKER" } })
    s.subjects.push({
      id: "s2",
      name: "OTHER-MARKER",
      points: [{ id: "o1", text: "OTHER-POINT" }],
      lessons: [
        {
          id: "l2",
          number: 1,
          started: true,
          entries: [{ who: "learner", text: "OTHER-WORDS" }],
        },
      ],
    })
    seed(s)
    fake.respondWith(afterScript({ question: "q?" }))
    await run()
    const d = developerTexts(0)
    expect(d).toContain("You are the tutor in Plato. A lesson has just ended.")
    expect(d).toContain("L-MARKER")
    expect(d).toContain("N-MARKER")
    expect(d).toMatch(/characters of room left/)
    expect(d).toContain(
      "Entry 3 (learner): I think a hash is a fingerprint of data"
    )
    expect(d).toContain("Entry 1 (tutor text, about point p1)")
    expect(d).not.toMatch(/OTHER-/)
    const body = requests()[0].body as {
      tools: { name: string }[]
      tool_choice: { name: string }
    }
    expect(body.tools.map((x) => x.name)).toEqual(["after"])
    expect(body.tool_choice.name).toBe("after")
  })
})

describe("the memory (D100–D102)", () => {
  it("is applied to the text as it is when saved: what the learner saved meanwhile stays", async () => {
    seed(
      ended({
        memory: {
          learner: "mine\nold tutor line",
          notes: "",
          learnerTutorLines: ["old tutor line"],
        },
      })
    )
    around(() => {
      // While the call is under way the learner saves a change in Settings.
      db.update(tutorMemory)
        .set({
          text: "mine, and more\nold tutor line CHANGED",
          tutorLines: "[]",
        })
        .where(eq(tutorMemory.kind, "learner"))
        .run()
    })
    fake.respondWith(
      afterScript({
        question: "q?",
        memory: {
          learner: {
            add: ["new tutor line"],
            replace: [{ old: "old tutor line", new: "replaced" }],
          },
        },
      })
    )
    await run()
    // The old line was changed by the learner: it is theirs, not replaced, and
    // the replacement's new line is not added; the addition comes at the end.
    expect(mem("learner")!.text).toBe(
      "mine, and more\nold tutor line CHANGED\nnew tutor line"
    )
  })

  it("replaces only its own lines and drops its oldest when a text is full, and saves the note beside a full text of the learner's", async () => {
    const learner = "L".repeat(1990)
    seed(ended({ memory: { learner, notes: "" } }))
    fake.respondWith(
      afterScript({
        question: "q?",
        memory: { learner: { add: ["x".repeat(100)] } },
      })
    )
    await run()
    expect(mem("learner")!.text).toBe(learner)
    expect(row().noteSavedAt).not.toBeNull()
  })
})

describe("when the work is cut off or fails", () => {
  it("starts again by itself after a restart: a run left marked running counts, and the note is saved once", async () => {
    seed(ended())
    db.update(lesson)
      .set({ afterRunningAt: clock - MIN, afterRuns: 0 })
      .where(eq(lesson.id, "l1"))
      .run()
    fake.respondWith(afterScript({ question: "q?" }))
    await run()
    expect(requests()).toHaveLength(1)
    expect(row()).toMatchObject({ afterRuns: 1, afterRunningAt: null })
    expect(row().noteSavedAt).not.toBeNull()
  })

  it("counts as failed after the third cut-off run, and makes no fourth call until Try again", async () => {
    seed(ended())
    db.update(lesson)
      .set({ afterRunningAt: clock - MIN, afterRuns: 2 })
      .where(eq(lesson.id, "l1"))
      .run()
    await run()
    expect(requests()).toHaveLength(0)
    expect(row()).toMatchObject({
      afterFailure: "could_not_finish",
      afterRuns: 3,
    })
    clock += 5 * DAY
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(0)
    fake.respondWith(afterScript({ question: "q?" }))
    expect(retryAfter(deps, "l1")).toBe(true)
    await afterIdle()
    expect(requests()).toHaveLength(1)
    expect(row()).toMatchObject({ afterRuns: 0, afterFailure: null })
    expect(row().noteSavedAt).not.toBeNull()
  })

  it("after a sleep, a failed call is run again by itself and counts a run; after three it has failed and no fourth call is made", async () => {
    seed(ended())
    let calls = 0
    deps = {
      ...deps,
      connection: {
        activeRegistrationId: () => chatgpt.activeRegistrationId(),
        clearUsageLimit: (r: string) => chatgpt.clearUsageLimit(r),
        respond: async () => {
          calls++
          clock += 5 * MIN // the computer slept
          await new Promise((r) => setTimeout(r, 80))
          throw new Error("fetch failed")
        },
      } as unknown as CallDeps["connection"],
    }
    await run()
    expect(calls).toBe(3)
    expect(row()).toMatchObject({
      afterFailure: "could_not_finish",
      afterRuns: 3,
    })
    tick(deps)
    await afterIdle()
    expect(calls).toBe(3)
  })

  it("stops at once with its reason when the call fails for another reason, without a second try by itself", async () => {
    seed(ended())
    fake.respondWith({ status: 500 } as never, afterScript({ question: "q?" }))
    await run()
    expect(requests()).toHaveLength(1)
    expect(row()).toMatchObject({
      afterFailure: "could_not_finish",
      afterRuns: 0,
    })
    clock += DAY
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(1)
    // Try again: the same job runs, and is completed once.
    retryAfter(deps, "l1")
    await afterIdle()
    expect(requests()).toHaveLength(2)
    expect(row().noteSavedAt).not.toBeNull()
  })

  it("stops for usage and for a lost connection, makes no call by itself, and is completed once when the learner tries again; opening again with usage still out never marks it as not finished", async () => {
    seed(ended())
    fake.respondWith({
      streamError: "subscription_sharing_usage_limit_exceeded",
    } as never)
    await run()
    expect(row()).toMatchObject({ afterFailure: "usage_limit", afterRuns: 0 })
    for (let i = 0; i < 3; i++) {
      clock += 10 * MIN
      tick(deps)
      await afterIdle()
    }
    expect(requests()).toHaveLength(1)
    // The learner tries again twice, with usage still out.
    for (let i = 0; i < 2; i++) {
      fake.respondWith({
        streamError: "subscription_sharing_usage_limit_exceeded",
      } as never)
      expect(retryAfter(deps, "l1")).toBe(true)
      await afterIdle()
      expect(row()).toMatchObject({ afterFailure: "usage_limit", afterRuns: 0 })
    }
    // Usage is back: one more press completes it, once.
    fake.respondWith(afterScript({ question: "q?" }))
    retryAfter(deps, "l1")
    await afterIdle()
    expect(row().noteSavedAt).not.toBeNull()
    expect(requests()).toHaveLength(4)
    tick(deps)
    await afterIdle()
    expect(requests()).toHaveLength(4)
  })

  it("stops with cannot_use when ChatGPT is not connected", async () => {
    seed(ended())
    deps = {
      ...deps,
      connection: {
        activeRegistrationId: () => null,
        clearUsageLimit: () => {},
        respond: async () => {
          throw new ConnectionUnavailable("not_connected")
        },
      } as unknown as CallDeps["connection"],
    }
    await run()
    expect(row().afterFailure).toBe("cannot_use")
    expect(requests()).toHaveLength(0)
  })
})

describe("what the worker does", () => {
  it("makes no call when no ended lesson lacks its note, in a day or more", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          points: [{ id: "p1", text: "One" }],
          lessons: [
            { id: "l1", number: 1, started: true, ended: true, note: "{}" },
            { id: "l2", number: 2, started: true },
          ],
        },
      ],
    })
    db.update(lesson)
      .set({ noteSavedAt: clock })
      .where(eq(lesson.id, "l1"))
      .run()
    for (let i = 0; i < 3; i++) {
      clock += DAY
      tick(deps)
      await afterIdle()
    }
    expect(requests()).toHaveLength(0)
  })

  it("does one job at a time, the oldest first", async () => {
    const a = ended()
    a.subjects.push({
      id: "s2",
      name: "Second",
      points: [{ id: "q1", text: "Q" }],
      lessons: [
        {
          id: "l2",
          number: 1,
          started: true,
          ended: true,
          entries: [{ who: "learner", text: "SECOND-LESSON" }],
        },
      ],
    })
    seed(a)
    db.update(lesson).set({ endedAt: clock }).where(eq(lesson.id, "l1")).run()
    db.update(lesson)
      .set({ endedAt: clock + 1 })
      .where(eq(lesson.id, "l2"))
      .run()
    around(() => {}, 100)
    fake.respondWith(
      afterScript({ question: "first?" }),
      afterScript({ question: "second?" })
    )
    kickAfter(deps)
    kickAfter(deps)
    await new Promise((r) => setTimeout(r, 30))
    expect(requests()).toHaveLength(0) // the first is still held
    await vi.waitFor(() => expect(requests()).toHaveLength(1))
    expect(developerTexts(0)).not.toContain("SECOND-LESSON")
    await afterIdle()
    expect(requests()).toHaveLength(2)
    expect(developerTexts(1)).toContain("SECOND-LESSON")
    expect(row("l1").noteSavedAt).not.toBeNull()
    expect(row("l2").noteSavedAt).not.toBeNull()
  })
})

describe("a correction counts from the next lesson (D65)", () => {
  const q = { tutor: { pieces: [{ type: "question", text: "ok?" }] } }

  it("gives a lesson the texts as they were when it began, and the next lesson the corrected ones", async () => {
    seed({
      memory: { learner: "OLD-LEARNER", notes: "OLD-NOTES" },
      subjects: [
        {
          id: "s1",
          points: [{ id: "p1", text: "One" }],
          lessons: [{ id: "l1", number: 1, agreed: true }],
        },
        {
          id: "s2",
          points: [{ id: "q1", text: "Two" }],
          lessons: [{ id: "l2", number: 1, agreed: true }],
        },
      ],
    })
    fake.respondWith(q, q, q)
    start(deps, "l1")
    await idle()
    // The learner corrects both texts in Settings during the lesson.
    db.update(tutorMemory)
      .set({ text: "NEW-LEARNER" })
      .where(eq(tutorMemory.kind, "learner"))
      .run()
    db.update(tutorMemory)
      .set({ text: "NEW-NOTES" })
      .where(eq(tutorMemory.kind, "notes"))
      .run()
    say(deps, "l1", { id: "m-0000001", text: "go on" })
    await idle()
    expect(developerTexts(0)).toContain("OLD-LEARNER")
    const during = developerTexts(1)
    expect(during).toContain("OLD-LEARNER")
    expect(during).toContain("OLD-NOTES")
    expect(during).not.toContain("NEW-")
    // The next lesson, in another subject, begins with the corrected texts.
    start(deps, "l2")
    await idle()
    const next = developerTexts(2)
    expect(next).toContain("NEW-LEARNER")
    expect(next).toContain("NEW-NOTES")
    expect(next).not.toContain("OLD-")
  })
})

describe("a job that ends after its database is closed", () => {
  it("leaves no unhandled rejection: the kick that follows a job catches its own error", async () => {
    seed(ended())
    fake.respondWith(afterScript({ question: "ok?" }))
    const seen: unknown[] = []
    const onRejection = (e: unknown) => seen.push(e)
    process.on("unhandledRejection", onRejection)
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      kickAfter(deps)
      t.close()
      await afterIdle()
      // An unhandled rejection is reported on a later turn of the loop.
      await new Promise((r) => setTimeout(r, 50))
      expect(seen).toEqual([])
      expect(logged).toHaveBeenCalled()
    } finally {
      process.off("unhandledRejection", onRejection)
      logged.mockRestore()
    }
  })
})
