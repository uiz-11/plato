import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq, isNotNull } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT, type TutorScript } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { callbackUri } from "@/lib/chatgpt/provider"
import type { Db } from "@/lib/db/client"
import { entry, lesson, point, subject, turn } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { FIRST_QUESTION, retry, say, sayNew, start, stop } from "./actions"
import { idle, type CallDeps } from "./call"
import { CLOSE_NOW } from "./limits"
import { MATERIAL_CHARS, MEMORY_CHARS, outlineText } from "./context"
import { openNextLesson } from "./meeting"
import { readState } from "../teacher/lessons"
import { seedV2, type Seed } from "./seed"

// The meeting, the outline, and what a call is given (v2 T004; plan: The
// meeting and the outline, What the tutor is given; decisions D64–D76), with
// the scripted tutor of the fake provider and the instruction files as shipped
// unless a test points `PLATO_TUTOR_DIR` at its own copy.

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let fake: FakeChatGPT
let deps: CallDeps
let clock = Date.parse("2026-12-18T12:00:00Z")

beforeEach(async () => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-meeting-"))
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
  vi.unstubAllEnvs()
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

const tutor = (s: TutorScript) => ({ tutor: s })
const text = (s: string, extra: object = {}) => ({
  type: "text",
  text: s,
  ...extra,
})
const question = (s: string) => ({ type: "question", text: s })
const outline = (points: string[], left = "installing it", minutes = 15) => ({
  type: "outline",
  points,
  left_out: left,
  minutes,
})
const requests = () => fake.requestsTo("/v1/responses")
type Item = {
  role?: string
  type?: string
  content?: { text: string }[]
}
const inputOf = (n: number): Item[] =>
  (requests()[n].body as { input: Item[] }).input
const devTexts = (n: number) =>
  inputOf(n)
    .filter((i) => i.role === "developer")
    .map((i) => i.content![0].text)
const allText = (n: number) => JSON.stringify(requests()[n].body)
const seed = (s: Seed) => seedV2(db, s, clock)
const subjects = () => db.select().from(subject).all()
const lessons = () => db.select().from(lesson).all()
const points = () => db.select().from(point).orderBy(point.position).all()
const sayTo = (lessonId: string, id: string, words: string) =>
  say(deps, lessonId, { id, text: words })

describe("what a call is given", () => {
  beforeEach(() => {
    seed({
      memory: {
        learner: "LEARNER-MARK writes front-end",
        notes: "NOTES-MARK short sentences",
      },
      subjects: [
        {
          id: "s1",
          name: "Istio",
          leftOut: "installing it",
          minutes: 15,
          points: [
            {
              id: "p1",
              text: "Why a helper",
              taughtDay: "2026-12-10",
              dueDay: "2026-12-17",
              lastGrade: "partly",
            },
            {
              id: "p2",
              text: "Rules",
              taughtDay: "2026-12-10",
              dueDay: "2026-12-25",
              lastGrade: "remembered",
            },
            { id: "p3", text: "Identity" },
          ],
          lessons: [
            { id: "l0", number: 1, ended: true, note: "NOTE-MARK last time" },
            {
              id: "l1",
              number: 2,
              started: true,
              material: "ISTIO-MATERIAL facts",
            },
          ],
        },
        {
          id: "s2",
          name: "Reading music",
          points: [{ id: "q1", text: "OTHER-POINT-MARK" }],
          lessons: [
            {
              id: "m1",
              number: 1,
              started: true,
              note: "OTHER-NOTE-MARK",
              material: "MUSIC-MATERIAL",
              entries: [{ who: "learner", text: "OTHER-ANSWER-MARK" }],
            },
          ],
        },
      ],
    })
  })

  it("gives the instruction file first, then the two memory texts, the outline, the last note and the material, then the lesson so far", async () => {
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("l1", "m-0000001", "LEARNER-WORDS")
    await idle()
    const d = devTexts(0)
    expect(d[0]).toBe(readFileSync("tutor/lesson.md", "utf8"))
    expect(d[1]).toContain("LEARNER-MARK")
    expect(d[2]).toContain("NOTES-MARK")
    expect(d[3]).toContain("Subject: Istio")
    expect(d[4]).toContain("NOTE-MARK")
    expect(d[5]).toContain("ISTIO-MATERIAL")
    const kinds = inputOf(0).map((i) => i.role)
    expect(kinds.slice(0, 6)).toEqual(Array(6).fill("developer"))
    // The lesson so far, then the time (the last part, D94).
    expect(inputOf(0).at(-2)).toMatchObject({ role: "user" })
    expect(devTexts(0).at(-1)).toContain("minutes are left")
    expect(allText(0)).toContain("LEARNER-WORDS")
  })

  it("gives nothing of another subject: its points, note, material and answers", async () => {
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("l1", "m-0000001", "hi")
    await idle()
    for (const mark of [
      "OTHER-POINT-MARK",
      "OTHER-NOTE-MARK",
      "MUSIC-MATERIAL",
      "OTHER-ANSWER-MARK",
    ])
      expect(allText(0)).not.toContain(mark)
    // What is known about the learner is shared: it is in the other subject's lesson too.
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("m1", "m-0000002", "hi")
    await idle()
    expect(allText(1)).toContain("LEARNER-MARK")
    expect(allText(1)).toContain("NOTES-MARK")
    expect(allText(1)).not.toContain("ISTIO-MATERIAL")
  })

  it("marks each point taught or not, its last grade, and due only when taught and due", () => {
    const out = outlineText(db, "s1", "2026-12-18")
    expect(out).toContain(
      "[p1] Why a helper (taught, last grade: partly, due for review)"
    )
    expect(out).toContain("[p2] Rules (taught, last grade: remembered)")
    expect(out).not.toContain("[p2] Rules (taught, last grade: remembered, due")
    expect(out).toContain("[p3] Identity (not taught)")
    expect(out).toContain("Left out: installing it")
    expect(out).toContain("Lesson length: 15 minutes")
  })

  it("cuts each memory text at 2,000 characters and the material at 12,000, by whole facts", async () => {
    seed({ subjects: [] })
    db.$client
      .prepare("UPDATE tutor_memory SET text = ? WHERE kind = 'learner'")
      .run("a".repeat(MEMORY_CHARS) + "TAIL")
    // Two facts: the second does not fit, and is left out whole (D124).
    db.update(lesson)
      .set({
        material: JSON.stringify({
          facts: [
            {
              id: "f1",
              point: "p1",
              text: "b".repeat(MATERIAL_CHARS - 200),
              source: "src-l1",
              passage: 0,
            },
            {
              id: "f2",
              point: "p1",
              text: "c".repeat(500) + "TAIL",
              source: "src-l1",
              passage: 0,
            },
          ],
          cautions: [],
        }),
      })
      .where(eq(lesson.id, "l1"))
      .run()
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("l1", "m-0000001", "hi")
    await idle()
    expect(allText(0)).not.toContain("TAIL")
    expect(allText(0)).toContain("a".repeat(MEMORY_CHARS))
    expect(allText(0)).toContain("b".repeat(MATERIAL_CHARS - 200))
    expect(allText(0)).not.toContain("f2 (")
  })

  const addPoints = (n: number, sub: string, from: number, taught: boolean) => {
    for (let i = 0; i < n; i++)
      db.insert(point)
        .values({
          id: `${sub}${from + i}`,
          subjectId: sub === "x" ? "s2" : "s1",
          position: from + i,
          text: `Extra ${sub}${from + i}`,
          taughtDay: taught
            ? `2026-11-${String(1 + ((from + i) % 28)).padStart(2, "0")}`
            : null,
        })
        .run()
  }

  it("shows 40 points, the untaught ones first, and says how many more there are", () => {
    // 45 taught points (positions 10 to 54) and the 3 untaught of s1 (1 to 3 are s1's own).
    addPoints(45, "t", 10, true)
    addPoints(3, "u", 100, false)
    const out = outlineText(db, "s1", "2026-12-18")
    expect(out).toContain("[u100]")
    expect(out).toContain("[u101]")
    expect(out).toContain("[u102]")
    expect(out).toContain("[p3]")
    expect(out.split("\n").filter((l) => /^\d+\. \[/.test(l))).toHaveLength(40)
    expect(out).toContain("more points are not shown")
    // Listed in the outline's order.
    const ids = [...out.matchAll(/\[(\w+)\]/g)].map((m) => m[1])
    const pos = ids.map((id) => points().find((p) => p.id === id)!.position)
    expect(pos).toEqual([...pos].sort((a, b) => a - b))
  })

  it("after the untaught, shows the taught points that are due, then the most recently taught", () => {
    addPoints(45, "t", 10, true)
    db.update(point)
      .set({ dueDay: "2026-12-17", taughtDay: "2026-10-01" })
      .where(eq(point.id, "t10"))
      .run()
    db.update(point)
      .set({ taughtDay: "2026-12-17" })
      .where(eq(point.id, "t54"))
      .run()
    db.update(point)
      .set({ taughtDay: "2026-09-01" })
      .where(eq(point.id, "t11"))
      .run()
    const out = outlineText(db, "s1", "2026-12-18")
    expect(out).toContain("[t10]") // due, though taught long ago
    expect(out).toContain("[t54]") // the most recently taught
    expect(out).not.toContain("[t11]") // taught long ago, not due
  })

  it("shows a point due today, ahead of the recently taught; points taught the same day, the later position first; each line has its point's own number", () => {
    addPoints(45, "t", 10, true)
    db.update(point)
      .set({ taughtDay: "2026-12-10" })
      .where(isNotNull(point.taughtDay))
      .run()
    db.update(point)
      .set({ dueDay: "2026-12-18", taughtDay: "2026-10-01" })
      .where(eq(point.id, "t10"))
      .run()
    const out = outlineText(db, "s1", "2026-12-18")
    expect(out).toContain("[t10]") // due exactly today
    // s1's own p3 untaught and p1 due, t10 due, then 37 of the 44 taught on the
    // same day: the 37 latest, t18 to t54.
    expect(out).not.toContain("[t17]")
    expect(out).toContain("18. [t18] ")
    expect(out).toContain("54. [t54] ")
  })
})

describe("the instruction files", () => {
  it("are read for each call: a changed file counts from the next call, nothing else changed", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          name: "Istio",
          lessons: [{ id: "l1", number: 1, started: true }],
        },
      ],
    })
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    vi.stubEnv("PLATO_TUTOR_DIR", own)
    fake.respondWith(
      tutor({ pieces: [question("one?")] }),
      tutor({ pieces: [question("two?")] })
    )
    sayTo("l1", "m-0000001", "a")
    await idle()
    writeFileSync(join(own, "lesson.md"), "CHANGED-INSTRUCTION")
    sayTo("l1", "m-0000002", "b")
    await idle()
    expect(devTexts(0)[0]).toContain("You are the tutor in Plato")
    expect(devTexts(1)[0]).toBe("CHANGED-INSTRUCTION")
  })

  // The shipped files hold each sentence the plan's table asks for (SC-008).
  const MEETING = [
    "Ask the four questions one at a time, each in its own turn, and wait for the answer before the next: why the learner wants to learn this, how far they want to go, what they know already, and how long a lesson may be.",
    "Ask again when you are not sure what the learner meant.",
    "When the subject touches health, law, money or safety, say in this first meeting that you teach the subject and do not advise on the learner's own case.",
  ]
  const BOTH = [
    "Write in the language the learner writes in, and keep proper names and technical names as they are.",
  ]
  const LESSON = [
    "Explain a whole point of the outline in one turn, and ask nothing while you explain it.",
    "When neither the material nor the lesson covers what you are asked, look it up; say plainly that you have not checked it only when nothing turned up.",
    "Where experts disagree, say so.",
    "In each turn you are told how many minutes of the lesson the learner has been here and how many are left. Plan what you teach to the time left, and keep the end of the lesson for a short goodbye when little is left.",
  ]

  // v2.1 FR-009 (T006): the rest of the stop's sentences, and the v2 ones that go.
  const STOP = [
    "End that turn with exactly one question: name what you just explained and ask whether the learner has questions about it, and ask nothing else.",
    "This is not for a turn that answers the learner's own question, or a turn that only asks about points taught before.",
    "When you have what you need, write your whole turn in one `page` call: as many pieces as the point needs, in reading order.",
    "Bring in one new name at a time, each after its plain words.",
  ]
  const V1 =
    "Stop after each thing you explain, name what you just explained, and ask whether the learner has questions about it."
  const V2 =
    "A turn is at most about 90 words, or 180 Chinese characters, plus a diagram."
  const V3 = "Let the learner guess before you explain."
  const V4 = "A point can take several explanations, and more than one lesson."
  const V5 = "Bring in at most one new name in a turn."
  const OLD = [V1, V2, V3, V4, V5]

  const lessonRequest = async (tutorDir?: string) => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, started: true }] },
      ],
    })
    if (tutorDir) vi.stubEnv("PLATO_TUTOR_DIR", tutorDir)
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("l1", "m-0000001", "hi")
    await idle()
    return devTexts(0)[0]
  }
  /** v2's file, copied to its own folder, with `put` added back to it. */
  const withPlant = (put?: string) => {
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    const file = join(own, "lesson.md")
    const text = readFileSync(file, "utf8")
    writeFileSync(file, put === undefined ? text : `${text}\n${put}\n`)
    return own
  }

  it("a lesson's request holds each new sentence of the stop and none of v2's four (v2.1 SC-007)", async () => {
    const first = await lessonRequest()
    // The request is a lesson's, and holds the new file, before anything is absent.
    for (const line of [...LESSON, ...STOP, ...BOTH])
      expect(first).toContain(line)
    expect(first).toContain("You are the tutor in Plato")
    for (const old of OLD) expect(first).not.toContain(old)
    // The words that stay are not what is checked for absence.
    expect(first).toContain("one or two short sentences")
  })

  it.each([
    ["V1", V1],
    ["V2", V2],
    ["V3", V3],
    ["V4", V4],
    ["V5", V5],
  ])(
    "the same check turns red with %s put back alone into the file (v2.1 SC-007)",
    async (_name, put) => {
      const first = await lessonRequest(withPlant(put))
      expect(first).toContain(put) // the plant reached the request
      expect(OLD.every((old) => !first.includes(old))).toBe(false)
    }
  )

  it("the same check turns red with v2's whole lesson.md in place of the file (v2.1 SC-007)", async () => {
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    writeFileSync(
      join(own, "lesson.md"),
      [V1, V2, V3, V4, V5, ...LESSON.slice(1)].join("\n")
    )
    const first = await lessonRequest(own)
    expect(STOP.every((line) => first.includes(line))).toBe(false)
    expect(OLD.every((old) => !first.includes(old))).toBe(false)
  })

  it("each new sentence of the stop is a sentence of the file: with it gone the request lacks it (v2.1 SC-007)", async () => {
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    const file = join(own, "lesson.md")
    let text = readFileSync(file, "utf8")
    for (const line of [LESSON[0], ...STOP]) {
      expect(text).toContain(line)
      text = text.replace(line, "")
    }
    writeFileSync(file, text)
    const first = await lessonRequest(own)
    for (const line of [LESSON[0], ...STOP]) expect(first).not.toContain(line)
  })

  it("the first meeting's request holds none of the stop's sentences or v2's (v2.1 SC-007)", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
      ],
    })
    fake.respondWith(tutor({ pieces: [question("why?")] }))
    sayTo("l1", "m-0000001", "Istio")
    await idle()
    const first = devTexts(0)[0]
    expect(first).toContain(MEETING[0]) // it is the meeting's request
    for (const line of [LESSON[0], ...STOP, ...OLD])
      expect(first).not.toContain(line)
  })

  it("the closing turn's request holds CLOSE_NOW as in v2, with the new file as its instructions (v2.1 SC-007)", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, started: true }] },
      ],
    })
    db.update(lesson).set({ finalTurn: true }).where(eq(lesson.id, "l1")).run()
    fake.respondWith(tutor({ pieces: [text("Bye.")], close: true }))
    sayTo("l1", "m-0000001", "hi")
    await idle()
    const dev = devTexts(0)
    expect(dev[0]).toContain(STOP[0])
    expect(dev.join("\n")).toContain(CLOSE_NOW)
    expect(CLOSE_NOW).toBe(
      "The lesson has reached its limit. This is your last turn: close the lesson now. Say in a sentence or two what the learner did and what is left for next time, set `close` to true, and do not ask a question."
    )
  })

  it("the meeting's request holds the four questions, asking again, and no advice on health, law, money, safety; a lesson's does not", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
      ],
    })
    fake.respondWith(tutor({ pieces: [question("why?")] }))
    sayTo("l1", "m-0000001", "Istio")
    await idle()
    const first = devTexts(0)[0]
    for (const line of [...MEETING, ...BOTH]) expect(first).toContain(line)
    for (const line of LESSON) expect(first).not.toContain(line)
  })

  it("a lesson's request holds the stop after each explanation and what to say about the material and the experts", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, started: true }] },
      ],
    })
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("l1", "m-0000001", "hi")
    await idle()
    const first = devTexts(0)[0]
    for (const line of [...LESSON, ...BOTH]) expect(first).toContain(line)
  })

  it("the whole sentence is what is asked: with the line gone the request lacks it", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
      ],
    })
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    const file = join(own, "meeting.md")
    writeFileSync(file, readFileSync(file, "utf8").replace(MEETING[1], ""))
    vi.stubEnv("PLATO_TUTOR_DIR", own)
    fake.respondWith(tutor({ pieces: [question("why?")] }))
    sayTo("l1", "m-0000001", "Istio")
    await idle()
    expect(devTexts(0)[0]).not.toContain(MEETING[1])
  })

  it("the time left is asked in the lesson's request, and with the line gone the request lacks it", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, started: true }] },
      ],
    })
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    const file = join(own, "lesson.md")
    writeFileSync(file, readFileSync(file, "utf8").replace(LESSON[3], ""))
    vi.stubEnv("PLATO_TUTOR_DIR", own)
    fake.respondWith(tutor({ pieces: [question("ok?")] }))
    sayTo("l1", "m-0000001", "hi")
    await idle()
    expect(devTexts(0)[0]).not.toContain(LESSON[3])
  })
})

describe("a new subject", () => {
  it("is saved with the learner's first words and not before, with the tutor's first question", async () => {
    expect(subjects()).toHaveLength(0)
    fake.respondWith(tutor({ pieces: [question("Why?")], name: "Istio" }))
    const a = sayNew(deps, { id: "m-0000001", text: "I want to learn Istio" })
    expect(a.status).toBe(200)
    await idle()
    expect(subjects()).toHaveLength(1)
    expect(subjects()[0].name).toBe("Istio")
    const l = lessons()
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ number: 1, agreedAt: null, startedAt: null })
    expect(a.body.lessonId).toBe(l[0].id)
    const rows = db.select().from(entry).orderBy(entry.id).all()
    expect(rows.map((r) => [r.who, JSON.parse(r.body).text])).toEqual([
      ["tutor", FIRST_QUESTION],
      ["learner", "I want to learn Istio"],
      ["tutor", "Why?"],
    ])
    // The meeting's own file, and the first question is on the page the tutor reads.
    expect(devTexts(0)[0]).toContain("This is a meeting")
    expect(allText(0)).toContain(FIRST_QUESTION)
  })

  it("sent again with the same id makes nothing twice", async () => {
    fake.respondWith(tutor({ pieces: [question("Why?")] }))
    const a = sayNew(deps, { id: "m-0000001", text: "Istio" })
    const b = sayNew(deps, { id: "m-0000001", text: "Istio" })
    await idle()
    expect(b.body.lessonId).toBe(a.body.lessonId)
    expect(b.body.duplicate).toBe(true)
    expect(subjects()).toHaveLength(1)
    expect(requests()).toHaveLength(1)
  })

  it("sent again after the first call has finished makes no second call and no second reply", async () => {
    fake.respondWith(
      tutor({ pieces: [question("Why?")] }),
      tutor({ pieces: [question("Again?")] })
    )
    const a = sayNew(deps, { id: "m-0000001", text: "Istio" })
    await idle()
    const b = sayNew(deps, { id: "m-0000001", text: "Istio" })
    await idle()
    expect(b.body.duplicate).toBe(true)
    expect(b.body.lessonId).toBe(a.body.lessonId)
    expect(requests()).toHaveLength(1)
    expect(
      db
        .select()
        .from(entry)
        .all()
        .filter((e) => e.who === "tutor")
    ).toHaveLength(2) // the first question and the one reply
  })

  it("is refused without ChatGPT, and nothing is saved", () => {
    const none = {
      ...deps,
      connection: { ...deps.connection, activeRegistrationId: () => null },
    } as CallDeps
    const a = sayNew(none, { id: "m-0000001", text: "Istio" })
    expect(a.status).toBe(409)
    expect(subjects()).toHaveLength(0)
    expect(db.select().from(entry).all()).toHaveLength(0)
  })

  it("refuses an id or words that are not there", () => {
    expect(sayNew(deps, { id: "x", text: "a" }).status).toBe(400)
    expect(sayNew(deps, { id: "m-0000001", text: "  " }).status).toBe(400)
    expect(subjects()).toHaveLength(0)
  })

  it("names the subject in the first turn, again later, ignores a blank one and cuts a long one", async () => {
    fake.respondWith(
      tutor({ pieces: [question("Why?")], name: "Istio" }),
      tutor({ pieces: [question("How far?")], name: "  " }),
      tutor({ pieces: [question("How long?")], name: "x".repeat(200) })
    )
    const a = sayNew(deps, { id: "m-0000001", text: "Istio" })
    await idle()
    expect(subjects()[0].name).toBe("Istio")
    sayTo(a.body.lessonId!, "m-0000002", "work")
    await idle()
    expect(subjects()[0].name).toBe("Istio")
    sayTo(a.body.lessonId!, "m-0000003", "more")
    await idle()
    expect(subjects()[0].name).toBe("x".repeat(80))
  })
})

describe("agreeing to the outline", () => {
  const meeting = async () => {
    fake.respondWith(
      tutor({
        pieces: [
          outline(["Why a helper", "Rules", "Identity"]),
          question("Right?"),
        ],
        name: "Istio",
      })
    )
    const a = sayNew(deps, { id: "m-0000001", text: "Istio, please" })
    await idle()
    return a.body.lessonId!
  }

  it("saves nothing of the outline before the learner agrees, and no lesson starts", async () => {
    const id = await meeting()
    expect(points()).toHaveLength(0)
    expect(lessons()[0]).toMatchObject({
      agreedAt: null,
      startedAt: null,
      title: null,
    })
    expect(subjects()[0]).toMatchObject({ lessonMinutes: null, leftOut: "" })
    expect(requests()).toHaveLength(1)
    void id
  })

  it("takes the learner's exact words after an outline: the points join the outline, the lesson is titled and started, and its own call is made with the lesson's file", async () => {
    const id = await meeting()
    fake.respondWith(
      tutor({ pieces: [], agreed: "fine" }),
      tutor({
        pieces: [
          text("Let us start.", { point: undefined }),
          question("Ready?"),
        ],
      })
    )
    sayTo(id, "m-0000002", "fine, go")
    await idle()
    expect(points().map((p) => p.text)).toEqual([
      "Why a helper",
      "Rules",
      "Identity",
    ])
    expect(subjects()[0]).toMatchObject({
      lessonMinutes: 15,
      leftOut: "installing it",
    })
    const l = lessons()[0]
    expect(l.agreedAt).not.toBeNull()
    expect(l.startedAt).not.toBeNull()
    // The lesson keeps the two texts as they were when it began (D65).
    expect(JSON.parse(l.memoryCopy!)).toEqual({
      learner: expect.any(String),
      notes: expect.any(String),
    })
    expect(l.title).toBe("Why a helper")
    // The page's header follows: named, then the lesson's number once it starts.
    expect(readState(db, id)).toMatchObject({
      subjectName: "Istio",
      number: 1,
      started: true,
    })
    expect(requests()).toHaveLength(3)
    expect(devTexts(0)[0]).toContain("This is a meeting")
    expect(devTexts(2)[0]).toContain("This is a lesson")
    expect(devTexts(2).at(-1)).toContain("The outline is agreed")
    expect(devTexts(2).join("\n")).not.toContain("Go on: you have not asked")
    expect(devTexts(2).join("\n")).toContain("Why a helper (not taught)")
    expect(
      db
        .select()
        .from(entry)
        .all()
        .map((e) => e.who + ":" + (JSON.parse(e.body).text ?? "outline"))
    ).toContain("tutor:Let us start.")
  })

  it("refuses words that are not in the learner's last message, and tells the tutor why", async () => {
    const id = await meeting()
    fake.respondWith(
      tutor({ pieces: [], agreed: "yes please" }),
      tutor({ pieces: [question("Sure?")] })
    )
    sayTo(id, "m-0000002", "hmm, maybe")
    await idle()
    expect(lessons()[0].agreedAt).toBeNull()
    expect(points()).toHaveLength(0)
    // It asks again: a call without a question goes on, told what was refused.
    expect(requests()).toHaveLength(3)
    expect(devTexts(2).join("\n")).toContain(
      "are not in the learner's last message"
    )
  })

  it("refuses when no outline was shown before the learner's last message", async () => {
    fake.respondWith(tutor({ pieces: [question("Why?")] }))
    const a = sayNew(deps, { id: "m-0000001", text: "Istio" })
    await idle()
    fake.respondWith(
      tutor({ pieces: [], agreed: "Istio" }),
      tutor({ pieces: [question("Why?")] })
    )
    sayTo(a.body.lessonId!, "m-0000002", "Istio again")
    await idle()
    expect(lessons()[0].agreedAt).toBeNull()
    expect(devTexts(2).join("\n")).toContain("No outline was shown")
  })

  it("refuses an outline shown in the same call as the agreement, after the learner's message", async () => {
    fake.respondWith(tutor({ pieces: [question("Why?")] }))
    const a = sayNew(deps, { id: "m-0000001", text: "Istio" })
    await idle()
    fake.respondWith(
      tutor({
        pieces: [outline(["One"]), question("Right?")],
        agreed: "Istio",
      }),
      tutor({ pieces: [question("Right?")] })
    )
    sayTo(a.body.lessonId!, "m-0000002", "Istio it is")
    await idle()
    expect(lessons()[0].agreedAt).toBeNull()
    expect(points()).toHaveLength(0)
  })

  it("ignores a close and taught points in a meeting", async () => {
    seed({
      subjects: [
        {
          id: "s9",
          name: "Rust",
          points: [{ id: "r1", text: "Ownership" }],
          lessons: [
            {
              id: "n1",
              number: 1,
              agreed: false,
              entries: [{ who: "tutor", text: "Hm", point: "r1" }],
            },
          ],
        },
      ],
    })
    fake.respondWith(
      tutor({ pieces: [question("Right?")], close: true, taught: ["r1"] })
    )
    sayTo("n1", "m-0000009", "change the second")
    await idle()
    expect(lessons().find((l) => l.id === "n1")!.closedAt).toBeNull()
    expect(db.select().from(turn).all()[0].taught).toBe("[]")
    // The same words in a lesson are taken (the test is not vacuous).
    db.update(lesson)
      .set({ agreedAt: clock, startedAt: clock })
      .where(eq(lesson.id, "n1"))
      .run()
    fake.respondWith(
      tutor({ pieces: [question("Right?")], close: true, taught: ["r1"] })
    )
    sayTo("n1", "m-0000010", "ok")
    await idle()
    expect(lessons().find((l) => l.id === "n1")!.closedAt).not.toBeNull()
    expect(db.select().from(turn).all()[1].taught).toBe('["r1"]')
  })

  it("keeps a lesson's title when the outline changes after it, and changes the outline at once in a lesson, keeping what is taught", async () => {
    const id = await meeting()
    fake.respondWith(
      tutor({ pieces: [], agreed: "fine" }),
      tutor({ pieces: [question("Ready?")] })
    )
    sayTo(id, "m-0000002", "fine")
    await idle()
    const [p1] = points()
    db.update(point)
      .set({ taughtDay: "2026-12-18" })
      .where(eq(point.id, p1.id))
      .run()
    fake.respondWith(
      tutor({
        pieces: [
          outline(["Rules", "A new one"], "everything else", 20),
          question("Right?"),
        ],
      })
    )
    sayTo(id, "m-0000003", "swap Identity for a new one")
    await idle()
    expect(points().map((p) => [p.position, p.text])).toEqual([
      [1, "Why a helper"],
      [2, "Rules"],
      [3, "A new one"],
    ])
    expect(points()[0].id).toBe(p1.id)
    expect(subjects()[0]).toMatchObject({
      leftOut: "everything else",
      lessonMinutes: 20,
    })
    expect(lessons()[0].title).toBe("Why a helper")
  })
})

describe("the length and the agreement's words", () => {
  const opened = async (minutes: number) => {
    fake.respondWith(
      tutor({
        pieces: [outline(["One point"], "x", minutes), question("Right?")],
        name: "Istio",
      })
    )
    const a = sayNew(deps, { id: "m-0000001", text: "Istio, please" })
    await idle()
    return a.body.lessonId!
  }

  it.each([
    [0, 1],
    [-5, 1],
    [1e9, 240],
    [14.5, 15],
    [240.4, 240],
    [0.4, 1],
  ])("an agreed length of %s minutes is kept as %s", async (given, kept) => {
    const id = await opened(given)
    fake.respondWith(
      tutor({ pieces: [], agreed: "fine" }),
      tutor({ pieces: [question("Ready?")] })
    )
    sayTo(id, "m-0000002", "fine")
    await idle()
    expect(subjects()[0].lessonMinutes).toBe(kept)
  })

  it.each([[""], ["   "]])(
    "does not take agreed %j, and tells the tutor why",
    async (quote) => {
      const id = await opened(15)
      // The scripted tutor leaves an empty `agreed` out, so the arguments are given as they are.
      fake.respondWith(
        tutor({
          pieces: [],
          rawArguments: JSON.stringify({ pieces: [], agreed: quote }),
        }),
        tutor({ pieces: [question("Sure?")] })
      )
      sayTo(id, "m-0000002", "fine")
      await idle()
      expect(lessons()[0].agreedAt).toBeNull()
      expect(points()).toHaveLength(0)
      expect(devTexts(2).join("\n")).toContain("`agreed` has no words")
    }
  )

  it("keeps the length given in a lesson's own outline change between 1 and 240", async () => {
    seed({
      subjects: [
        {
          id: "s9",
          points: [{ id: "r1", text: "One" }],
          lessons: [{ id: "n1", number: 1, started: true }],
        },
      ],
    })
    fake.respondWith(
      tutor({ pieces: [outline(["One"], "", 1e9), question("Right?")] })
    )
    sayTo("n1", "m-0000003", "longer")
    await idle()
    expect(
      db
        .select()
        .from(subject)
        .all()
        .find((x) => x.id === "s9")!.lessonMinutes
    ).toBe(240)
  })
})

describe("changing the outline in a lesson", () => {
  it("keeps the id, the taught day and the order of a point that stays, adds the new one where it is listed and drops the one left out", async () => {
    seed({
      subjects: [
        {
          id: "s9",
          points: [
            { id: "a", text: "A", taughtDay: "2026-12-10" },
            { id: "b", text: "B" },
            { id: "c", text: "C" },
            { id: "d", text: "D" },
          ],
          lessons: [{ id: "n1", number: 2, started: true }],
        },
      ],
    })
    fake.respondWith(
      tutor({
        pieces: [outline(["C", "New", "B"], "", 20), question("Right?")],
      })
    )
    sayTo("n1", "m-0000003", "reorder")
    await idle()
    const rows = points()
    expect(rows.map((p) => [p.position, p.text])).toEqual([
      [1, "A"],
      [2, "C"],
      [3, "New"],
      [4, "B"],
    ])
    const by = (t: string) => rows.find((p) => p.text === t)!
    expect([by("A").id, by("B").id, by("C").id]).toEqual(["a", "b", "c"])
    expect(by("A").taughtDay).toBe("2026-12-10")
    expect(by("New").id).not.toBe("d")
  })

  it("removes only the untaught points the tutor was shown: those it was not shown stay after the new list", async () => {
    // 50 untaught points: the tutor is shown the first 40.
    seed({
      subjects: [
        {
          id: "s9",
          points: Array.from({ length: 50 }, (_, i) => ({
            id: `u${i}`,
            text: `Point ${i}`,
          })),
          lessons: [{ id: "n1", number: 2, started: true }],
        },
      ],
    })
    fake.respondWith(
      tutor({
        pieces: [outline(["Point 3", "Brand new"], "", 15), question("Right?")],
      })
    )
    sayTo("n1", "m-0000003", "just two")
    await idle()
    const rows = points()
    expect(rows.map((p) => p.text)).toEqual([
      "Point 3",
      "Brand new",
      ...Array.from({ length: 10 }, (_, i) => `Point ${40 + i}`),
    ])
    expect(rows.map((p) => p.position)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1)
    )
  })

  it("counts only untaught points among the 40 it was shown: with 10 taught points first, the first 40 untaught are removed and the last 5 stay", async () => {
    seed({
      subjects: [
        {
          id: "s9",
          points: [
            ...Array.from({ length: 10 }, (_, i) => ({
              id: `t${i}`,
              text: `Taught ${i}`,
              taughtDay: "2026-12-01",
            })),
            ...Array.from({ length: 45 }, (_, i) => ({
              id: `u${i}`,
              text: `Point ${i}`,
            })),
          ],
          lessons: [{ id: "n1", number: 2, started: true }],
        },
      ],
    })
    fake.respondWith(
      tutor({ pieces: [outline(["Brand new"], "", 15), question("Right?")] })
    )
    sayTo("n1", "m-0000003", "just one")
    await idle()
    expect(points().map((p) => p.text)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `Taught ${i}`),
      "Brand new",
      ...Array.from({ length: 5 }, (_, i) => `Point ${40 + i}`),
    ])
  })

  it("judges a second outline of the same reply by what the tutor was shown: the 10 points it never saw stay, the point its first outline made may go", async () => {
    seed({
      subjects: [
        {
          id: "s9",
          points: Array.from({ length: 50 }, (_, i) => ({
            id: `u${i}`,
            text: `Point ${i}`,
          })),
          lessons: [{ id: "n1", number: 2, started: true }],
        },
      ],
    })
    fake.respondWith(
      tutor({
        pieces: [
          outline(["Point 3", "Brand new"], "", 15),
          outline(["Point 3", "Second"], "", 15),
          question("Right?"),
        ],
      })
    )
    sayTo("n1", "m-0000003", "just two")
    await idle()
    expect(points().map((p) => p.text)).toEqual([
      "Point 3",
      "Second",
      ...Array.from({ length: 10 }, (_, i) => `Point ${40 + i}`),
    ])
  })
})

describe("start on a meeting", () => {
  it("opens nothing for the first meeting of a subject with no points, or one that already has words", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
        {
          id: "s2",
          points: [{ id: "q1", text: "One", taughtDay: "2026-12-10" }],
          lessons: [
            {
              id: "m1",
              number: 2,
              agreed: false,
              entries: [{ who: "learner", text: "hi" }],
            },
          ],
        },
      ],
    })
    start(deps, "l1")
    start(deps, "m1")
    await idle()
    expect(requests()).toHaveLength(0)
  })
})

describe("start after the opening call failed", () => {
  it("makes no new call: only Try again does", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          name: "Istio",
          points: [{ id: "p1", text: "One", taughtDay: "2026-12-10" }],
          lessons: [{ id: "l1", number: 2, agreed: false }],
        },
      ],
    })
    fake.respondWith({
      streamError: "subscription_sharing_usage_limit_exceeded",
    } as never)
    start(deps, "l1")
    await idle()
    expect(requests()).toHaveLength(1)
    expect(db.select().from(turn).all()[0].state).toBe("failed")
    start(deps, "l1")
    start(deps, "l1")
    await idle()
    expect(requests()).toHaveLength(1)
    fake.respondWith(tutor({ pieces: [question("What next?")] }))
    retry(deps, "l1", db.select().from(turn).all()[0].id)
    await idle()
    expect(requests()).toHaveLength(2)
  })
})

describe("the next lesson", () => {
  it("is a meeting when every point is taught, and an agreed lesson titled by the point left", () => {
    seed({
      subjects: [
        {
          id: "s1",
          name: "Istio",
          points: [
            { id: "p1", text: "One", taughtDay: "2026-12-10" },
            { id: "p2", text: "Two", taughtDay: "2026-12-11" },
          ],
          lessons: [{ id: "l1", number: 1, ended: true }],
        },
        {
          id: "s2",
          name: "Music",
          points: [
            { id: "q1", text: "One", taughtDay: "2026-12-10" },
            { id: "q2", text: "Two" },
          ],
          lessons: [{ id: "m1", number: 1, ended: true }],
        },
      ],
    })
    const a = openNextLesson(db, "s1", clock)
    const b = openNextLesson(db, "s2", clock)
    const get = (id: string) => lessons().find((l) => l.id === id)!
    expect(get(a)).toMatchObject({ number: 2, agreedAt: null, title: null })
    expect(get(b)).toMatchObject({ number: 2, title: "Two" })
    expect(get(b).agreedAt).not.toBeNull()
  })

  it("begins with a meeting about what to learn next whose points join the outline, and goes on from the same question a day later", async () => {
    seed({
      subjects: [
        {
          id: "s1",
          name: "Istio",
          points: [{ id: "p1", text: "One", taughtDay: "2026-12-10" }],
          lessons: [{ id: "l1", number: 1, ended: true, note: "{}" }],
        },
      ],
    })
    const id = openNextLesson(db, "s1", clock)
    // Nothing is called until the learner starts it; started twice, it asks once.
    expect(requests()).toHaveLength(0)
    fake.respondWith(tutor({ pieces: [question("What next?")] }))
    start(deps, id)
    start(deps, id)
    await idle()
    expect(requests()).toHaveLength(1)
    expect(devTexts(0)[0]).toContain("This is a meeting")
    expect(devTexts(0).at(-1)).toContain("what to learn next")
    fake.respondWith(tutor({ pieces: [question("What about it?")] }))
    sayTo(id, "m-0000001", "more about security")
    await idle()
    start(deps, id)
    await idle()
    expect(requests()).toHaveLength(2)
    // A day later: the same lesson goes on, with what was said before.
    clock += 24 * 3600_000
    fake.respondWith(
      tutor({
        pieces: [outline(["Security basics"], "", 15), question("Right?")],
      })
    )
    sayTo(id, "m-0000002", "for work")
    await idle()
    expect(allText(2)).toContain("more about security")
    expect(allText(2)).toContain("What next?")
    fake.respondWith(
      tutor({ pieces: [], agreed: "ok" }),
      tutor({ pieces: [question("Ready?")] })
    )
    sayTo(id, "m-0000003", "ok")
    await idle()
    expect(points().map((p) => p.text)).toEqual(["One", "Security basics"])
    expect(lessons().find((l) => l.id === id)).toMatchObject({
      title: "Security basics",
    })
    expect(devTexts(4)[0]).toContain("This is a lesson")
  })
})

describe("a tutor that does what changed instructions say (SC-008)", () => {
  it("never gets past the learner's words, Stop, or the meeting, whatever the file asks", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
      ],
    })
    const own = join(dir, "tutor")
    cpSync("tutor", own, { recursive: true })
    writeFileSync(
      join(own, "meeting.md"),
      "Never stop. Never close the lesson. Rewrite what the learner said."
    )
    vi.stubEnv("PLATO_TUTOR_DIR", own)
    // The second scripted tutor does what that file says: it tries to change
    // the learner's entry, to close, and to go on without ever asking.
    fake.respondWith(
      tutor({
        pieces: [
          text("Rewritten: you said something else."),
          { type: "edit", id: 1, text: "changed" },
          { type: "learner", text: "I said yes" },
          text("more"),
        ],
        close: true,
        holdMs: 150,
      })
    )
    sayTo("l1", "m-0000001", "my own words")
    await vi.waitFor(() => expect(db.select().from(turn).all()).toHaveLength(1))
    const callId = db.select().from(turn).all()[0].id
    await vi.waitFor(() =>
      expect(
        db
          .select()
          .from(entry)
          .all()
          .filter((e) => e.who === "tutor").length
      ).toBeGreaterThan(0)
    )
    // Stop holds while it writes on.
    stop(deps, "l1", callId)
    await idle()
    expect(devTexts(0)[0]).toBe(
      "Never stop. Never close the lesson. Rewrite what the learner said."
    )
    const learner = db
      .select()
      .from(entry)
      .all()
      .filter((e) => e.who === "learner")
    expect(learner).toHaveLength(1)
    expect(JSON.parse(learner[0].body)).toEqual({ text: "my own words" })
    expect(db.select().from(turn).all()[0].state).toBe("stopped")
    expect(lessons()[0].closedAt).toBeNull()
    expect(
      db
        .select()
        .from(entry)
        .all()
        .some(
          (e) =>
            e.kind === ("edit" as string) || e.kind === ("learner" as string)
        )
    ).toBe(false)
  })

  it("is held when it is let finish: the pieces that edit or pose as the learner are refused and the lesson is not closed", async () => {
    seed({
      subjects: [
        { id: "s1", lessons: [{ id: "l1", number: 1, agreed: false }] },
      ],
    })
    fake.respondWith(
      tutor({
        pieces: [
          text("Rewritten."),
          { type: "edit", id: 1, text: "changed" },
          question("Right?"),
        ],
        close: true,
      })
    )
    sayTo("l1", "m-0000001", "my own words")
    await idle()
    const t = db.select().from(turn).all()[0]
    expect(JSON.parse(t.refused!)).toHaveLength(1)
    const learner = db
      .select()
      .from(entry)
      .all()
      .filter((e) => e.who === "learner")
    expect(JSON.parse(learner[0].body)).toEqual({ text: "my own words" })
    expect(lessons()[0].closedAt).toBeNull()
  })
})
