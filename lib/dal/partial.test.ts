import { randomUUID } from "node:crypto"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { clearContentCache, getCourse } from "@/lib/content/load"
import type { Db } from "@/lib/db/client"
import {
  build,
  chatgptRegistration,
  courseRequest,
  lessonProgress,
  session,
} from "@/lib/db/schema"
import type { BuildState } from "@/lib/builder/types"
import type { ReviewQueueItem } from "@/lib/engine/session"
import { LEAP, putLesson, putSchedule, setNow, setupDal } from "@/test/dal"
import {
  CHECKPOINTS,
  LESSONS,
  PARTIAL_ID as ENC,
  partialRoot,
  publish,
  type Target,
} from "@/test/partial"

import {
  getAnswersView,
  getCourseHeader,
  getSourcesView,
  getSyllabusView,
} from "./course"
import { getBuildPage } from "./builds"
import { applyPlayerEvent, getPlayerUnit } from "./player"
import { startNewSession } from "./sessions"
import { getTodayView } from "./today"

// Learning with a partial course (v1.2 T008; FR-011–FR-013, D29–D31): the
// fixture course with only some lessons built, as the app publishes them.

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

const g = globalThis as { __platoChatgpt?: unknown }

let db: Db
let close: () => void
let at: number
let root: string
const DAY = "2026-11-24"
const [L1, L2] = LESSONS
const L1_CONCEPTS = ["c-shared-key", "c-kerckhoffs", "c-key-length"]

/** The connection as `readBuildBlock` reads it. */
function connection(state: string, usageLimited = false) {
  g.__platoChatgpt = {
    status: () => ({ state, active: { usageLimited } }),
  }
}

beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow(`${DAY}T12:00:00Z`)
  connection("connected")
})
afterEach(() => {
  delete g.__platoChatgpt
  vi.useRealTimers()
  close()
  rmSync(root, { recursive: true, force: true })
})

/** The course with `targets` built, as the catalog's content root. */
function useCourse(targets: Target[]) {
  root = partialRoot(targets)
  vi.stubEnv("PLATO_CONTENT_DIR", root)
  clearContentCache()
}

/** A lesson or checkpoint build of the course in `state`. */
function putBuild(
  targetId: string,
  state: BuildState,
  targetKind: "lesson" | "checkpoint" = "lesson"
) {
  const requestId = randomUUID()
  const id = randomUUID()
  db.insert(courseRequest)
    .values({ id: requestId, text: "Encryption", createdAt: at })
    .run()
  db.insert(build)
    .values({
      id,
      seq: Math.floor(Math.random() * 1e9),
      requestId,
      origin: "app",
      state,
      stage: "write",
      notBuiltReason: state === "not_built" ? "The sources fell short." : null,
      courseId: ENC,
      targetKind,
      targetId,
      createdAt: at,
      updatedAt: at,
      finishedAt: state === "not_built" ? at : null,
    })
    .run()
  return id
}

/** Lesson 1 done; leap-years' concepts due today, for a review block. */
function lesson1DoneWithReviews() {
  putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
  putLesson(db, LEAP, "leap-rule", { at: at - 3 * 864e5, day: "2026-11-21" })
  for (const id of ["c-tropical-year", "c-julian", "c-gregorian-rule"])
    putSchedule(db, LEAP, id, { dueDay: DAY, lastEventDay: "2026-11-21" })
}

const sessionRow = (id: string) =>
  db
    .select()
    .from(session)
    .all()
    .find((s) => s.id === id)!

/** Answers the whole review block. */
async function answerAll(id: string, lastActiveMs = 1000) {
  const n = (sessionRow(id).reviewQueue as ReviewQueueItem[]).length
  for (let i = 0; i < n; i++) {
    const eventId = randomUUID()
    const reviews = { unit: "reviews" as const, index: i }
    await applyPlayerEvent(id, {
      id: eventId,
      expected: { session: reviews, lesson: null },
      activeMs: 1000,
      event: {
        kind: "answer",
        answer: { kind: "rating", grade: "remembered" },
      },
    })
    await applyPlayerEvent(id, {
      id: randomUUID(),
      expected: { session: { ...reviews, answered: eventId }, lesson: null },
      activeMs: i === n - 1 ? lastActiveMs : 1000,
      event: { kind: "answer-next" },
    })
  }
}

describe("a session in a partial course (D30, K1)", () => {
  it("takes a lesson built during the reviews in the same session", async () => {
    useCourse([L1])
    lesson1DoneWithReviews()
    putBuild(L2.id, "building")
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    // Lesson 2 is not built, so the session starts with reviews only.
    expect(sessionRow(id).position).toEqual({ unit: "reviews", index: 0 })
    expect((await getPlayerUnit(id)).frame.title).toBe("Reviews")

    publish(root, L2, [L1, L2])
    await answerAll(id)
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "lesson", lessonId: L2.id },
      endedAt: null,
    })
  })

  it("ends with the reviews while the lesson is still building, and says so", async () => {
    useCourse([L1])
    lesson1DoneWithReviews()
    putBuild(L2.id, "building")
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    await answerAll(id)
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
    const view = await getPlayerUnit(id)
    expect(view.unit).toMatchObject({
      kind: "summary",
      line: "3 reviews. Next time, Lesson 2 (building).",
      keepGoing: null,
    })
  })

  it("does not take a lesson built meanwhile when the budget has run out", async () => {
    useCourse([L1])
    lesson1DoneWithReviews()
    putBuild(L2.id, "building")
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    publish(root, L2, [L1, L2])
    await answerAll(id, 15 * 60_000)
    expect(sessionRow(id).position).toEqual({ unit: "end", screen: "summary" })
  })

  it("never jumps past an unbuilt lesson to a later built one", async () => {
    useCourse([L1, LESSONS[2]])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    // No reviews and no built target: the session holds nothing.
    expect(sessionRow(id)).toMatchObject({
      position: { unit: "end", screen: "summary" },
      endedAt: at,
    })
  })
})

describe("the course page and Today with an unbuilt next lesson (D31)", () => {
  it("shows the build status in place of the main button", async () => {
    useCourse([L1])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    const buildId = putBuild(L2.id, "queued")
    const header = await getCourseHeader(ENC)
    expect(header.mainButton).toBeNull()
    expect(header.unbuilt).toEqual({
      line: "Lesson 2 is queued",
      state: "queued",
      buildId,
    })
    expect(header.connection).toBeNull()
    // leap-years is Ready and can start, so Today offers it first (D31).
    expect((await getTodayView()).card).toMatchObject({
      kind: "ready",
      courseId: LEAP,
    })
    // With Lesson 1's reviews due, the session says what comes after them.
    for (const id of L1_CONCEPTS)
      putSchedule(db, ENC, id, { dueDay: DAY, lastEventDay: "2026-11-23" })
    expect((await getTodayView()).card).toMatchObject({
      kind: "session",
      text: "Your session: 3 reviews. Lesson 2 is queued.",
      actions: ["start-session"],
    })
  })

  it("shows the connection action when ChatGPT cannot build (FR-003)", async () => {
    useCourse([L1])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    connection("not_connected")
    const header = await getCourseHeader(ENC)
    expect(header.mainButton).toBeNull()
    expect(header.unbuilt).toMatchObject({
      line: "Lesson 2 is waiting for ChatGPT",
      state: "waiting",
      buildId: null,
    })
    expect(header.connection).toEqual({
      title: "Reconnect ChatGPT to build the rest of this course",
      detail:
        "Lessons 2–4 and 2 checkpoints can't be built until you do. Built lessons still work.",
      settings: true,
    })
    for (const id of L1_CONCEPTS)
      putSchedule(db, ENC, id, { dueDay: DAY, lastEventDay: "2026-11-23" })
    expect((await getTodayView()).card).toMatchObject({
      kind: "session",
      text: "Your session: 3 reviews. Lesson 2 is waiting for ChatGPT.",
      actions: ["start-session", "open-settings"],
    })
  })

  it("a lesson that wasn't built keeps its reason's build page when ChatGPT cannot build", async () => {
    useCourse([L1])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    const buildId = putBuild(L2.id, "not_built")
    connection("not_connected")
    expect((await getCourseHeader(ENC)).unbuilt).toEqual({
      line: "Lesson 2 wasn't built",
      state: "not_built",
      buildId,
    })
    // The row offers Try again once ChatGPT can build (D48); the header never
    // does (D78).
    expect(
      (await getSyllabusView(ENC)).modules[0].lessons[1].build?.retry
    ).toBe(false)
    connection("connected")
    expect((await getCourseHeader(ENC)).unbuilt).toEqual({
      line: "Lesson 2 wasn't built",
      state: "not_built",
      buildId,
    })
    expect(
      (await getSyllabusView(ENC)).modules[0].lessons[1].build?.retry
    ).toBe(true)
  })

  it.each([
    [
      "connected",
      true,
      "You've reached your ChatGPT usage limit",
      "then",
      false,
    ],
    [
      "not_eligible",
      false,
      "This ChatGPT account can't build courses",
      "you switch accounts",
      true,
    ],
  ])(
    "words the course's connection notice for %s (WF-C2)",
    async (state, usageLimited, title, until, settings) => {
      useCourse([L1])
      connection(state, usageLimited)
      const notice = (await getCourseHeader(ENC)).connection!
      expect(notice.title).toContain(title)
      expect(notice.detail).toContain(`can't be built until ${until}.`)
      expect(notice.settings).toBe(settings)
    }
  )

  it("offers Build lesson on a Planned lesson, and Build checkpoint only once its module's lessons are built (D44(c))", async () => {
    useCourse([L1])
    putBuild(L2.id, "queued")
    const view = async () => (await getSyllabusView(ENC)).modules
    const lessons = (await view())[0].lessons
    // Queued Lesson 2 has a build, not an offer; Lesson 3 is Planned.
    expect(lessons[1].build).toMatchObject({ state: "queued", offer: null })
    const [, m2] = await view()
    expect(m2.lessons[0].build).toMatchObject({
      state: "planned",
      offer: { after: 1 },
    })
    // Lessons are unbuilt: no Build checkpoint.
    expect((await view())[0].checkpoint.build!.offer).toBeNull()
    expect(m2.checkpoint.build!.offer).toBeNull()

    useCourse([L1, L2])
    expect((await view())[0].checkpoint.build).toMatchObject({
      state: "planned",
      offer: { after: 1 },
    })
    // Module 2 still has unbuilt lessons.
    expect((await view())[1].checkpoint.build!.offer).toBeNull()
  })

  it("a checkpoint that wasn't built has Try again on its row and not in the header (D78)", async () => {
    useCourse(LESSONS)
    for (const l of LESSONS)
      putLesson(db, ENC, l.id, { at: at - 864e5, day: "2026-11-23" })
    const buildId = putBuild("shared-secrets", "not_built", "checkpoint")
    connection("connected")
    expect((await getCourseHeader(ENC)).unbuilt).toEqual({
      line: "Checkpoint 1 wasn't built",
      state: "not_built",
      buildId,
    })
    expect(
      (await getSyllabusView(ENC)).modules[0].checkpoint.build
    ).toMatchObject({ state: "not_built", retry: true })
  })

  it("offers nothing while ChatGPT cannot build", async () => {
    useCourse([L1, L2])
    connection("not_connected")
    const [m1, m2] = (await getSyllabusView(ENC)).modules
    expect(m1.checkpoint.build).toMatchObject({ state: "waiting", offer: null })
    expect(m2.lessons[0].build).toMatchObject({ state: "waiting", offer: null })
  })

  it("a queued build keeps its status and build page when ChatGPT cannot build, in the header and in Syllabus (WF-C2)", async () => {
    useCourse([L1])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    const buildId = putBuild(L2.id, "queued")
    connection("not_connected")
    expect((await getCourseHeader(ENC)).unbuilt).toMatchObject({
      line: "Lesson 2 is queued",
      state: "queued",
      buildId,
    })
    const [m1, m2] = (await getSyllabusView(ENC)).modules
    expect(m1.lessons[1].build).toMatchObject({ state: "queued", buildId })
    // Only a Planned part waits for ChatGPT.
    expect(m2.lessons[0].build).toMatchObject({ state: "waiting" })
  })

  it("shows no connection notice on a course built whole", async () => {
    useCourse([...LESSONS, ...CHECKPOINTS])
    connection("not_connected")
    expect((await getCourseHeader(ENC)).connection).toBeNull()
    expect((await getSyllabusView(ENC)).partial).toBe(false)
  })

  it("keeps the main button for a built next lesson", async () => {
    useCourse([L1, L2])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    const header = await getCourseHeader(ENC)
    expect(header.mainButton).toEqual({ label: "Continue Lesson 2" })
    expect(header.unbuilt).toBeNull()
  })

  it("counts progress over the outline, and the Syllabus loads", async () => {
    useCourse([L1])
    putLesson(db, ENC, L1.id, { at: at - 864e5, day: "2026-11-23" })
    const syllabus = await getSyllabusView(ENC)
    expect(syllabus.completed).toBe("1 of 4 completed")
    expect(syllabus.modules[0].lessons[1]).toMatchObject({
      lessonId: L2.id,
      title: "Fingerprints for data",
      status: "not_started",
      menu: null,
    })
  })
})

describe("Answers and Sources read the outline (FR-013)", () => {
  it("lists unbuilt lessons under their key questions", async () => {
    useCourse([L1])
    const view = await getAnswersView(ENC)
    expect(view.keyQuestions.map((q) => [q.id, q.lessons])).toEqual([
      ["q1", "Lessons 1, 3"],
      ["q2", "Lessons 1, 2, 3"],
      ["q3", "Lessons 2, 4"],
      ["q4", "Lesson 4"],
    ])
  })

  it("lists every source of the outline", async () => {
    useCourse([])
    const view = await getSourcesView(ENC)
    const ids = view.groups.flatMap((g) => g.sources.map((s) => s.id))
    expect(ids).toContain("src-shannon")
    expect(ids).toContain("src-rsa")
  })
})

// A built checkpoint's exercises live in `checkpoints/<module>.yaml`, in no
// lesson file (v1.2 D4).
describe("a built checkpoint of a partial course", () => {
  const cpAt = (index: number, answered?: string) => ({
    session: answered
      ? {
          unit: "checkpoint" as const,
          moduleId: "shared-secrets",
          index,
          answered,
        }
      : { unit: "checkpoint" as const, moduleId: "shared-secrets", index },
    lesson: null,
  })
  const answers: Array<Record<string, unknown>> = [
    { type: "mc", optionId: "x-secrets-key-copy" },
    { type: "fill", text: "1024" },
    { type: "scenario", optionId: "x-secrets-vendor-aes" },
    { type: "mc", optionId: "x-secrets-download-hash" },
    {
      type: "spot",
      sentenceId: "x-secrets-spot-key",
      fixId: "x-secrets-spot-nokey",
    },
    { type: "short", text: "a key", ticked: [0] },
  ]

  it("plays end to end: its items render on their lessons, answers mark, and the result shows", async () => {
    useCourse([L1, L2, CHECKPOINTS[0]])
    putLesson(db, ENC, L1.id, { at: at - 2 * 864e5, day: "2026-11-22" })
    putLesson(db, ENC, L2.id, { at: at - 864e5, day: "2026-11-23" })
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    expect(sessionRow(id).position).toEqual(cpAt(0).session)

    const view = await getPlayerUnit(id)
    if (view.unit.kind !== "checkpoint") throw new Error(view.unit.kind)
    expect(view.unit.total).toBe(6)
    expect(
      view.unit.items.map((i) => [i.exercise.id, i.briefKey.split("/").at(-1)])
    ).toEqual([
      ["x-secrets-key", L1.id],
      ["x-secrets-bits", L1.id],
      ["x-secrets-vendor", L1.id],
      ["x-secrets-download", L2.id],
      ["x-secrets-spot", L2.id],
      ["x-secrets-short", L2.id],
    ])
    expect(view.unit.items[0].rendered.prompt.children.length).toBeGreaterThan(
      0
    )

    for (const [index, response] of answers.entries()) {
      const eventId = randomUUID()
      expect(
        await applyPlayerEvent(id, {
          id: eventId,
          expected: cpAt(index),
          activeMs: 1000,
          event: {
            kind: "answer",
            answer: {
              kind: "exercise",
              response,
              confidence: response.type === "short" ? null : "sure",
            },
          } as never,
        })
      ).toEqual({ ok: true })
      await applyPlayerEvent(id, {
        id: randomUUID(),
        expected: cpAt(index, eventId),
        activeMs: 1000,
        event: { kind: "answer-next" },
      })
    }
    const done = await getPlayerUnit(id)
    if (done.unit.kind !== "checkpoint") throw new Error(done.unit.kind)
    expect(done.unit.result).toMatchObject({
      heading: "Module 1 checkpoint",
      score: "5 of 6 right",
    })
  })
})

describe("builds Plato queues as the learner goes (v1.2 T006, D44)", () => {
  const REQUEST = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b"

  /**
   * The course as the app published it: its manifest entry names its request,
   * and ChatGPT can build on registration r1.
   */
  function asAppCourse() {
    const file = join(root, "published.json")
    const m = JSON.parse(readFileSync(file, "utf8")) as {
      courses: { id: string; requestId?: string }[]
    }
    for (const c of m.courses) if (c.id === ENC) c.requestId = REQUEST
    writeFileSync(file, JSON.stringify(m))
    clearContentCache()
    db.insert(courseRequest)
      .values({ id: REQUEST, text: "Encryption", createdAt: at })
      .run()
    db.insert(chatgptRegistration)
      .values({
        id: "r1",
        clientId: "oaiapp_r1",
        subject: "user-r1",
        planUsage: true,
        createdAt: at,
        updatedAt: at,
      })
      .run()
    g.__platoChatgpt = {
      status: () => ({
        state: "connected",
        active: { id: "r1", usageLimited: false },
      }),
    }
  }

  const partBuilds = () =>
    db
      .select({
        kind: build.targetKind,
        id: build.targetId,
        state: build.state,
      })
      .from(build)
      .all()

  function modules() {
    return getCourse(ENC)!.course.modules
  }

  it("entering a lesson for the first time queues the next one, and coming back after a cancel does not", async () => {
    useCourse([L1])
    asAppCourse()
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(id)
    expect(partBuilds()).toEqual([
      { kind: "lesson", id: L2.id, state: "queued" },
    ])

    db.update(build)
      .set({ state: "cancelled", finishedAt: at })
      .where(eq(build.targetId, L2.id))
      .run()
    await getPlayerUnit(id)
    expect(partBuilds()).toEqual([
      { kind: "lesson", id: L2.id, state: "cancelled" },
    ])
  })

  it("starting a session queues a checkpoint once its module is built and its last lesson started", async () => {
    useCourse(LESSONS)
    asAppCourse()
    const [first] = modules()
    for (const l of first.lessons)
      putLesson(db, ENC, l, { at: at - 864e5, day: "2026-11-23" })
    await startNewSession({ kind: "standard", courseId: ENC })
    expect(partBuilds()).toContainEqual({
      kind: "checkpoint",
      id: first.id,
      state: "queued",
    })
  })

  it("offers Try again on a part's latest failure only, and links an older one to its retry (D48)", async () => {
    useCourse([L1])
    asAppCourse()
    const put = (id: string, seq: number, state: BuildState) =>
      db
        .insert(build)
        .values({
          id,
          seq,
          requestId: REQUEST,
          origin: "app",
          registrationId: "r1",
          state,
          stage: "write",
          notBuiltReason:
            state === "not_built" ? "The sources fell short." : null,
          courseId: ENC,
          targetKind: "lesson",
          targetId: L2.id,
          createdAt: at,
          updatedAt: at,
          finishedAt: state === "queued" ? null : at,
        })
        .run()
    put("b-failed", 10, "not_built")
    expect((await getBuildPage("b-failed"))!.part).toMatchObject({
      label: "Lesson 2",
      canTryAgain: true,
      retriedAs: null,
    })

    // Tried again: the failure is no longer the latest outcome.
    put("b-retry", 11, "queued")
    expect((await getBuildPage("b-failed"))!.part).toMatchObject({
      canTryAgain: false,
      retriedAs: "b-retry",
    })

    // The retry was cancelled: the failure is the latest outcome again.
    db.update(build)
      .set({ state: "cancelled", finishedAt: at })
      .where(eq(build.id, "b-retry"))
      .run()
    expect((await getBuildPage("b-failed"))!.part).toMatchObject({
      canTryAgain: true,
      retriedAs: null,
    })

    // Tried again and failed again: only the newer failure offers it.
    put("b-failed-again", 12, "not_built")
    expect((await getBuildPage("b-failed"))!.part).toMatchObject({
      canTryAgain: false,
      retriedAs: "b-failed-again",
    })
    expect((await getBuildPage("b-failed-again"))!.part).toMatchObject({
      canTryAgain: true,
      retriedAs: null,
    })

    // And never while ChatGPT cannot build.
    connection("not_connected")
    expect((await getBuildPage("b-failed-again"))!.part!.canTryAgain).toBe(
      false
    )
  })

  it("queues nothing when one of a step's builds cannot be queued, and the lesson still starts", async () => {
    // Module 1 built, its earlier lessons done: entering its last lesson
    // queues the next lesson and then the module's checkpoint.
    useCourse(LESSONS)
    const [first] = modules()
    rmSync(root, { recursive: true, force: true })
    useCourse(LESSONS.filter((t) => first.lessons.includes(t.id)))
    asAppCourse()
    for (const l of first.lessons.slice(0, -1))
      putLesson(db, ENC, l, { at: at - 864e5, day: "2026-11-23" })
    // The checkpoint's build cannot be written.
    db.$client.exec(
      "CREATE TRIGGER no_checkpoints BEFORE INSERT ON build WHEN NEW.target_kind = 'checkpoint' BEGIN SELECT RAISE(ABORT, 'no room'); END"
    )
    const { id } = await startNewSession({ kind: "standard", courseId: ENC })
    await getPlayerUnit(id)
    // Not half of it: the next lesson's build went with the checkpoint's.
    expect(partBuilds()).toEqual([])
    expect(
      db
        .select()
        .from(lessonProgress)
        .all()
        .some((r) => r.lessonId === first.lessons.at(-1))
    ).toBe(true)
  })
})
