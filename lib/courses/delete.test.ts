// Deleting a course or a request (v1.4 T011; plan "Delete"; D45–D48). Two
// courses are built by the real runner with the fixture model, the learner's
// rows are seeded for both, and the delete runs against the real database,
// catalog, publication lock and runner. Failures are made on disk.

import { randomUUID } from "node:crypto"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { loadBuild } from "@/lib/builder/store"
import {
  appPublisher,
  readBuiltManifest,
  withPublicationLock,
} from "@/lib/builds/publication"
import { buildPart, pauseBuild, type ActionDeps } from "@/lib/builds/requests"
import { loadCourseDir, clearContentCache } from "@/lib/content/load"
import type { LoadedCourse } from "@/lib/content/load"
import { readRequests, reviewsAnsweredOn, shownUp } from "@/lib/dal/load"
import { insertNote, reinsertNote, removeNote } from "@/lib/dal/notes"
import {
  applyPlayerEvent,
  exitPlayerSession,
  getPlayerUnit,
  saveDraftText,
} from "@/lib/dal/player"
import type { Db } from "@/lib/db/client"
import { applyPendingRestore, backup, stageRestore } from "@/lib/db/files"
import { migrationsFolder } from "@/lib/db/migrate"
import {
  answerNote,
  attempt,
  build,
  conceptSchedule,
  courseRequest,
  draft,
  guessAnswer,
  lessonProgress,
  session,
  shownUpDay,
} from "@/lib/db/schema"
import type { ReviewQueueItem } from "@/lib/engine/session"
import { setNow } from "@/test/dal"
import { createHarness, FIXTURES, type Harness } from "@/test/runner"

import {
  deleteCourse,
  deleteRequest,
  MAX_DELETE_ROUNDS,
  type DeleteDeps,
  type DeleteRunner,
} from "./delete"

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

const g = globalThis as { __platoDb?: Db }
const DAY = "2026-12-01"
let AT: number
let h: Harness
/** Folders a test made read-only, given back their mode afterwards. */
const locked: string[] = []
const scratch: string[] = []

/** The DAL reads the app's database and catalog: here, the harness's. */
function useHarness(next: Harness) {
  h = next
  g.__platoDb = h.db
  vi.stubEnv("PLATO_CONTENT_DIR", FIXTURES)
  vi.stubEnv("PLATO_BUILT_DIR", h.roots.built)
  vi.stubEnv("PLATO_PASSCODE", "")
  vi.stubEnv("PLATO_COOKIE_SECRET", "")
  vi.stubEnv("PLATO_TEST_HOOKS", "")
  vi.stubEnv("PLATO_TIME_ZONE", "UTC")
  clearContentCache()
}

beforeEach(() => {
  AT = setNow(`${DAY}T12:00:00Z`)
  useHarness(createHarness())
})
afterEach(async () => {
  for (const dir of locked.splice(0)) chmodSync(dir, 0o755)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await h.runner.stop()
  delete g.__platoDb
  h.close()
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true })
  clearContentCache()
})

function readOnly(dir: string) {
  chmodSync(dir, 0o555)
  locked.push(dir)
}

function deferred<T = void>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

/** Resolves on the next turns of the event loop, so pending work can run. */
const settle = () => new Promise((r) => setTimeout(r, 20))

/** Whether `p` is still pending after the event loop has run a while. */
async function pending(p: Promise<unknown>): Promise<boolean> {
  const marker = Symbol()
  return (await Promise.race([p, settle().then(() => marker)])) === marker
}

// ---------------------------------------------------------------------------
// Courses

interface Built {
  requestId: string
  courseId: string
  course: LoadedCourse
}

function loaded(courseId: string): LoadedCourse {
  const entry = readBuiltManifest(h.roots.built).find((e) => e.id === courseId)
  return loadCourseDir(
    join(h.roots.built, "courses", courseId),
    entry!,
    h.roots.built,
    "built"
  )
}

/** An outline course with Lesson 1 built, and its source store (v1.2 D39). */
async function outlineCourse(): Promise<Built> {
  const r = h.submit("how-encryption-works")
  h.db
    .update(build)
    .set({ targetKind: "outline" })
    .where(eq(build.id, r.buildId))
    .run()
  await h.drain()
  const courseId = loadBuild(h.db, r.buildId).courseId!
  expect(courseId).toBeTruthy()
  return { requestId: r.requestId, courseId, course: loaded(courseId) }
}

/** A whole course built at once. */
async function fullCourse(): Promise<Built> {
  const r = h.submit("leap-years")
  await h.drain()
  const courseId = loadBuild(h.db, r.buildId).courseId!
  expect(courseId).toBeTruthy()
  return { requestId: r.requestId, courseId, course: loaded(courseId) }
}

function actions(): ActionDeps {
  return {
    db: h.db,
    connection: {
      status: () => ({
        state: "connected",
        active: { id: "r1", usageLimited: false },
      }),
      clearUsageLimit: () => {},
    },
    runner: {
      poke: () => {},
      approveRepeat: () => {},
      wakeRetry: (id) => h.runner.wakeRetry(id),
      cancel: (id) => h.runner.cancel(id),
      replace: (id, create) => h.runner.replace(id, create),
      carryWorkspace: () => false,
      dropWorkspace: () => {},
    },
    catalog: () => ({
      published: readBuiltManifest(h.roots.built),
      notBuilt: [],
    }),
    now: () => ++h.clock.t,
    course: (id) => loaded(id),
  }
}

/** Queues a lesson of an outline course that is not built yet. */
function queueLesson(c: Built, n: number): string {
  const lessonId = c.course.outline[n].id
  const r = buildPart(actions(), c.courseId, "lesson", lessonId)
  expect(r.ok).toBe(true)
  return (r as { buildId: string }).buildId
}

/** What a delete uses, on the harness's runner as it is now. */
function deps(runner: DeleteRunner = h.runner): DeleteDeps {
  return {
    db: h.db,
    runner,
    roots: h.roots,
    sources: h.sources,
    now: () => ++h.clock.t,
    log: { error: () => {} },
  }
}

/** The harness's runner, recording each build's state once it settled. */
function recording() {
  const settled: {
    id: string
    state: string
    courseId: string | null
    rows: number
  }[] = []
  const runner: DeleteRunner = {
    async cancelAndSettle(id) {
      const r = await h.runner.cancelAndSettle(id)
      const b = loadBuild(h.db, id)
      settled.push({
        id,
        state: b.state,
        courseId: b.courseId,
        rows: h.db.select().from(build).all().length,
      })
      return r
    },
    dropWorkspace: (id) => h.runner.dropWorkspace(id),
    poke: () => h.runner.poke(),
  }
  return { runner, settled }
}

// ---------------------------------------------------------------------------
// The learner's rows

/** A review item of `c`'s first lesson's concept `i`, asked by its prompt. */
const reviewOf = (c: Built, i: number): ReviewQueueItem => ({
  courseId: c.courseId,
  conceptId: c.course.lessons[0].lesson.concepts[i].id,
  version: { kind: "prompt", index: 0 },
})

/**
 * Progress, a guess, a review and a recall answered today, schedules, a
 * note, one draft of each kind and an ended session, all of `c`. Returns
 * the session's id.
 */
function seedLearner(c: Built): string {
  const { db } = h
  const { lesson } = c.course.lessons[0]
  const courseId = c.courseId
  const sessionId = randomUUID()
  db.insert(session)
    .values({
      id: sessionId,
      kind: "standard",
      minutes: 15,
      courseId,
      fromCourseId: courseId,
      reviewQueue: [reviewOf(c, 0)],
      position: { unit: "end", screen: "summary" },
      startedAt: AT - 3_600_000,
      endedAt: AT - 3_000_000,
    })
    .run()
  db.insert(lessonProgress)
    .values({
      courseId,
      lessonId: lesson.id,
      position: { step: "done" },
      lastSessionId: sessionId,
      completedAt: AT - 3_000_000,
      completedDay: DAY,
      updatedAt: AT - 3_000_000,
    })
    .run()
  const guess = lesson.guesses[0]
  db.insert(guessAnswer)
    .values({
      courseId,
      lessonId: lesson.id,
      guessId: guess.id,
      optionId: guess.options[0].id,
      answeredAt: AT - 3_500_000,
    })
    .run()
  const answer = (context: "review" | "recall", conceptId: string | null) =>
    db
      .insert(attempt)
      .values({
        id: randomUUID(),
        sessionId,
        context,
        courseId,
        conceptId,
        exerciseId: null,
        response: { kind: "rating", grade: "remembered" },
        grade: "remembered",
        day: DAY,
        answeredAt: AT - 3_400_000,
      })
      .run()
  answer("review", lesson.concepts[0].id)
  answer("recall", null)
  for (const concept of lesson.concepts)
    db.insert(conceptSchedule)
      .values({
        courseId,
        conceptId: concept.id,
        lessonDay: DAY,
        dueDay: DAY,
        intervalDays: 1,
        ease: 2.5,
        lastEventDay: DAY,
      })
      .run()
  db.insert(answerNote)
    .values({
      id: randomUUID(),
      courseId,
      keyQuestionId: c.course.course.keyQuestions[0].id,
      lessonId: lesson.id,
      text: "A note",
      createdAt: AT - 3_300_000,
      updatedAt: AT - 3_300_000,
    })
    .run()
  const exercise = lesson.exercises[0].id
  for (const key of [
    `recall:${courseId}:${lesson.id}`,
    `short:${courseId}:${exercise}`,
    `review:${courseId}:${lesson.concepts[0].id}:0`,
    `read:${courseId}:${lesson.id}`,
  ])
    db.insert(draft).values({ key, text: "typed", updatedAt: AT }).run()
  db.insert(shownUpDay).values({ day: DAY }).onConflictDoNothing().run()
  return sessionId
}

// ---------------------------------------------------------------------------
// What refers to what

/**
 * Every table of the database, classified by how its rows can refer to a
 * course or request. A new table fails the test until it is classified here.
 */
const TABLES: Record<string, "course" | "build" | "none"> = {
  course_request: "course",
  lesson_progress: "course",
  guess_answer: "course",
  attempt: "course",
  concept_schedule: "course",
  answer_note: "course",
  draft: "course",
  session: "course",
  build: "build",
  build_stage: "build",
  build_step: "build",
  build_activity: "build",
  build_notice: "build",
  // The days shown up are kept (FR-009); they name no course.
  shown_up_day: "none",
  settings: "none",
  chatgpt_registration: "none",
  chatgpt_connection: "none",
  __drizzle_migrations: "none",
}

function tables(): string[] {
  return h.db
    .all<{ name: string }>(
      sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .map((t) => t.name)
}

/** Every row of every table, as JSON text, by table. */
function rows(): Record<string, string[]> {
  const all: Record<string, string[]> = {}
  for (const t of tables())
    all[t] = h.db
      .all<Record<string, unknown>>(sql.raw(`SELECT * FROM "${t}"`))
      .map((r) => JSON.stringify(r))
      .sort()
  return all
}

/** The ids a course's data can be found by: course, request, builds. */
function idsOf(c: Pick<Built, "requestId"> & { courseId?: string }) {
  const builds = h.db
    .select({ id: build.id })
    .from(build)
    .where(eq(build.requestId, c.requestId))
    .all()
    .map((b) => b.id)
  return [c.requestId, ...(c.courseId ? [c.courseId] : []), ...builds]
}

/** Rows that mention any of `ids`, by table. */
function rowsNaming(ids: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [t, list] of Object.entries(rows())) {
    const hits = list.filter((r) => ids.some((id) => r.includes(id)))
    if (hits.length) out[t] = hits
  }
  return out
}

/** Every file under `dir`, with its contents, by relative path. */
function files(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(e.parentPath, e.name)
    out[path.slice(dir.length + 1)] = e.isFile()
      ? readFileSync(path, "latin1")
      : ""
  }
  return out
}

/** Every file of the data folders: the database's, the built root, builds. */
function dataFiles(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dir of new Set([join(h.dbPath, ".."), join(h.roots.built, "..")]))
    for (const [path, text] of Object.entries(files(dir)))
      // The database is searched by its rows.
      if (!/plato\.db(-wal|-shm)?$/.test(path)) out[join(dir, path)] = text
  return out
}

/** Paths, or files whose contents, name any of `ids`. */
const filesNaming = (ids: string[]) =>
  Object.entries(dataFiles())
    .filter(([path, text]) =>
      ids.some((id) => path.includes(id) || text.includes(id))
    )
    .map(([path]) => path)

/** The rows and files of `c`, to compare before and after. */
function snapshot(c: Built) {
  return {
    rows: rowsNaming(idsOf(c)),
    files: files(join(h.roots.built, "courses", c.courseId)),
    store: files(join(h.sources, c.courseId)),
    entry: readBuiltManifest(h.roots.built).find((e) => e.id === c.courseId),
  }
}

// ---------------------------------------------------------------------------

describe("deleting a course (FR-009, SC-003)", () => {
  it("leaves no record or file that refers to it, and the other course's rows and files as they were", async () => {
    const x = await outlineCourse()
    const y = await fullCourse()
    const xSession = seedLearner(x)
    seedLearner(y)
    // A queued lesson build of the course, so it has an active build too.
    queueLesson(x, 1)

    // Every table is classified, and each that can refer to a course has
    // rows of both, so the checks below cannot pass on empty tables.
    expect(tables().sort()).toEqual(Object.keys(TABLES).sort())
    for (const c of [x, y]) {
      const ids = idsOf(c)
      for (const [t, kind] of Object.entries(TABLES))
        if (kind !== "none")
          expect(
            rowsNaming(ids)[t]?.length ?? 0,
            `${t} of ${c.courseId}`
          ).toBeGreaterThan(0)
    }
    expect(filesNaming([x.courseId])).not.toEqual([])
    expect(existsSync(join(h.sources, x.courseId))).toBe(true)

    const xIds = idsOf(x)
    const other = snapshot(y)
    const reviewsBefore = reviewsAnsweredOn(h.db, DAY)
    const shownBefore = shownUp(h.db)

    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })

    expect(rowsNaming(xIds)).toEqual({})
    // Its lessons and concepts are not named anywhere either.
    const content = [
      ...x.course.outline.map((l) => l.id),
      ...x.course.lessons[0].lesson.concepts.map((c) => c.id),
    ]
    expect(rowsNaming(content)).toEqual({})
    expect(
      filesNaming([...xIds, ...content.filter((id) => id.length > 8)])
    ).toEqual([])
    expect(readBuiltManifest(h.roots.built).map((e) => e.id)).toEqual([
      y.courseId,
    ])
    expect(snapshot(y)).toEqual(other)
    expect(other.files).not.toEqual({})

    // Its ended session, which held nothing else, is deleted.
    expect(
      h.db.select().from(session).where(eq(session.id, xSession)).get()
    ).toBeUndefined()
    expect(reviewsAnsweredOn(h.db, DAY)).toBe(reviewsBefore - 1)
    expect(shownUp(h.db)).toEqual(shownBefore)
    expect(shownUp(h.db).days).toBe(1)
    // The course is gone from the catalog.
    expect(readRequests(h.db).map((r) => r.id)).toEqual([y.requestId])
  }, 60_000)

  it("deletes a Not built request the same way, and it does not come back as Not started", async () => {
    const y = await fullCourse()
    seedLearner(y)
    const r = h.submit("leap-years", { decline: "Too broad" })
    await h.drain()
    expect(loadBuild(h.db, r.buildId).state).toBe("not_built")
    const ids = idsOf(r)
    expect(rowsNaming(ids).build_activity?.length).toBeGreaterThan(0)
    const other = snapshot(y)
    // Its workspace, as a Not built build that offers start-over keeps it.
    mkdirSync(join(h.workspaces, r.buildId, "stages"), { recursive: true })
    expect(filesNaming(ids)).not.toEqual([])

    expect(await deleteRequest(deps(), r.requestId)).toEqual({ ok: true })

    expect(rowsNaming(ids)).toEqual({})
    expect(filesNaming(ids)).toEqual([])
    expect(readRequests(h.db).map((q) => q.id)).toEqual([y.requestId])
    expect(snapshot(y)).toEqual(other)
    // A second delete finds nothing.
    expect(await deleteRequest(deps(), r.requestId)).toEqual({
      ok: false,
      reason: "unavailable",
    })
  }, 60_000)

  it("refuses a request the operator holds, and a course the operator published, writing nothing", async () => {
    await fullCourse()
    const r = h.submit("leap-years")
    // The operator reserves a request with no app build (v1.1 FR-022).
    h.db.delete(build).where(eq(build.id, r.buildId)).run()
    h.db
      .update(courseRequest)
      .set({ operatorReservedAt: AT })
      .where(eq(courseRequest.id, r.requestId))
      .run()
    const before = { rows: rows(), files: dataFiles() }

    expect(await deleteRequest(deps(), r.requestId)).toEqual({
      ok: false,
      reason: "reserved",
    })
    // `leap-years` is the deployed fixture course: the operator's.
    expect(await deleteCourse(deps(), "leap-years")).toEqual({
      ok: false,
      reason: "operator",
    })
    expect({ rows: rows(), files: dataFiles() }).toEqual(before)
  }, 60_000)

  it("refuses a request the operator holds before cancelling any of its builds", async () => {
    const r = h.submit("leap-years")
    // The operator reserves it once the app's build ended, and builds it
    // in the pipeline: an active build of origin `operator` (v1.1 FR-022).
    await h.runner.cancel(r.buildId)
    h.db
      .update(courseRequest)
      .set({ operatorReservedAt: AT })
      .where(eq(courseRequest.id, r.requestId))
      .run()
    const row = h.db.select().from(build).where(eq(build.id, r.buildId)).get()!
    const op = `${r.buildId}-op`
    h.db
      .insert(build)
      .values({
        ...row,
        id: op,
        origin: "operator",
        state: "queued",
        seq: row.seq + 1,
        finishedAt: null,
        pauseReason: null,
        notBuiltReason: null,
        queueOrder: (row.queueOrder ?? row.seq) + 1000,
      })
      .run()
    const before = { rows: rows(), files: dataFiles() }
    const { runner, settled } = recording()

    expect(await deleteRequest(deps(runner), r.requestId)).toEqual({
      ok: false,
      reason: "reserved",
    })
    expect(settled).toEqual([])
    expect(loadBuild(h.db, op).state).toBe("queued")
    expect({ rows: rows(), files: dataFiles() }).toEqual(before)
  }, 60_000)

  it("refuses a request whose course the operator published before cancelling any of its builds", async () => {
    const r = h.submit("leap-years")
    // The deployed catalog names the request: the operator built it.
    const deployed = mkdtempSync(join(tmpdir(), "plato-deployed-"))
    scratch.push(deployed)
    cpSync(FIXTURES, deployed, { recursive: true })
    const manifest = JSON.parse(
      readFileSync(join(deployed, "published.json"), "utf8")
    ) as { courses: { id: string; requestId?: string }[] }
    manifest.courses[0].requestId = r.requestId
    writeFileSync(join(deployed, "published.json"), JSON.stringify(manifest))
    clearContentCache()
    const before = { rows: rows(), files: dataFiles() }

    expect(
      await deleteRequest(
        { ...deps(), roots: { ...h.roots, deployed } },
        r.requestId
      )
    ).toEqual({ ok: false, reason: "operator" })
    expect(loadBuild(h.db, r.buildId).state).toBe("queued")
    expect({ rows: rows(), files: dataFiles() }).toEqual(before)
  }, 60_000)

  it("keeps the rows under its id when a deployed course now has the same id, and deletes the rest", async () => {
    const x = await outlineCourse()
    seedLearner(x)
    // The operator later deployed a course with the same id and no request:
    // the catalog shows that one, so the rows under the id are its own.
    const deployed = mkdtempSync(join(tmpdir(), "plato-deployed-"))
    scratch.push(deployed)
    cpSync(FIXTURES, deployed, { recursive: true })
    const manifest = JSON.parse(
      readFileSync(join(deployed, "published.json"), "utf8")
    ) as { courses: { id: string; publishedAt: string }[] }
    manifest.courses.push({
      id: x.courseId,
      publishedAt: "2026-12-01T00:00:00Z",
    })
    writeFileSync(join(deployed, "published.json"), JSON.stringify(manifest))
    clearContentCache()
    // A build of another request, such as the operator's, naming that id.
    const other = h.submit("leap-years")
    h.db
      .update(build)
      .set({ courseId: x.courseId })
      .where(eq(build.id, other.buildId))
      .run()
    const kept = rowsNaming([x.courseId])
    for (const t of [
      "lesson_progress",
      "attempt",
      "concept_schedule",
      "session",
    ])
      expect(kept[t]?.length ?? 0, t).toBeGreaterThan(0)

    expect(
      await deleteRequest(
        { ...deps(), roots: { ...h.roots, deployed } },
        x.requestId
      )
    ).toEqual({ ok: true })

    for (const t of [
      "lesson_progress",
      "attempt",
      "concept_schedule",
      "session",
    ])
      expect(rowsNaming([x.courseId])[t], t).toEqual(kept[t])
    expect(rowsNaming([x.requestId])).toEqual({})
    expect(loadBuild(h.db, other.buildId).courseId).toBe(x.courseId)
    expect(readBuiltManifest(h.roots.built).map((e) => e.id)).not.toContain(
      x.courseId
    )
  }, 60_000)

  it("fails, deleting nothing, when the deployed manifest cannot be read", async () => {
    const r = h.submit("leap-years")
    const deployed = mkdtempSync(join(tmpdir(), "plato-deployed-"))
    scratch.push(deployed)
    writeFileSync(join(deployed, "published.json"), "{ not json")
    clearContentCache()
    const broken = { ...deps(), roots: { ...h.roots, deployed } }
    const before = { rows: rows(), files: dataFiles() }

    expect(await deleteRequest(broken, r.requestId)).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(await deleteCourse(broken, "leap-years")).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(loadBuild(h.db, r.buildId).state).toBe("queued")
    expect({ rows: rows(), files: dataFiles() }).toEqual(before)
  }, 60_000)

  it("refuses a request the operator reserved while the delete waited for the lock", async () => {
    const r = h.submit("leap-years", { decline: "Too broad" })
    await h.drain()
    const gate = deferred()
    const held = withPublicationLock(h.roots.built, () => gate.promise)
    const deleting = deleteRequest(deps(), r.requestId)
    expect(await pending(deleting)).toBe(true)
    h.db
      .update(courseRequest)
      .set({ operatorReservedAt: AT })
      .where(eq(courseRequest.id, r.requestId))
      .run()
    const before = { rows: rows(), files: dataFiles() }
    gate.resolve()
    await held
    expect(await deleting).toEqual({ ok: false, reason: "reserved" })
    expect({ rows: rows(), files: dataFiles() }).toEqual(before)
  }, 60_000)
})

describe("the course's builds (FR-009: cancel first)", () => {
  it("cancels a queued and a paused build before any row goes", async () => {
    const x = await outlineCourse()
    const queued = queueLesson(x, 1)
    const paused = queueLesson(x, 2)
    expect(pauseBuild(actions(), paused)).toEqual({ ok: true })
    expect(loadBuild(h.db, paused).state).toBe("paused")
    const rowsBefore = h.db.select().from(build).all().length
    const { runner, settled } = recording()

    expect(await deleteCourse(deps(runner), x.courseId)).toEqual({ ok: true })

    expect(settled.map((s) => [s.id, s.state, s.rows]).sort()).toEqual(
      [
        [queued, "cancelled", rowsBefore],
        [paused, "cancelled", rowsBefore],
      ].sort()
    )
    expect(rowsNaming(idsOf(x).concat(queued, paused))).toEqual({})
  }, 60_000)

  it("cancels a running build and waits for its run to end, even one that settles late, before rows go", async () => {
    const r = h.submit("leap-years")
    const entered = deferred<AbortSignal | undefined>()
    const late = deferred()
    // The held call ignores the abort and returns only when released.
    h.hook.fn = async (n, _task, _id, signal) => {
      if (n !== 3) return
      entered.resolve(signal)
      await late.promise
    }
    expect(await h.runner.tick()).toBe(true)
    let runEnded = false
    const tick = h.runner.tick().then(() => {
      runEnded = true
    })
    const signal = await entered.promise
    const ids = idsOf(r)

    const deleting = deleteRequest(deps(), r.requestId)
    expect(await pending(deleting)).toBe(true)
    // Cancelled and aborted, but its rows stay while the run goes on.
    expect(signal?.aborted).toBe(true)
    expect(loadBuild(h.db, r.buildId).state).toBe("cancelled")
    expect(runEnded).toBe(false)

    late.resolve()
    expect(await deleting).toEqual({ ok: true })
    expect(runEnded).toBe(true)
    await tick
    expect(rowsNaming(ids)).toEqual({})
    expect(filesNaming(ids)).toEqual([])
  }, 60_000)

  it("cancels a build queued, or one started, while it waits for the lock", async () => {
    const x = await outlineCourse()
    // Something else holds the lock, as a publication would.
    const gate = deferred()
    const held = withPublicationLock(h.roots.built, () => gate.promise)
    const { runner, settled } = recording()
    const deleting = deleteCourse(deps(runner), x.courseId)
    expect(await pending(deleting)).toBe(true)
    expect(settled).toEqual([])

    // A lesson starts, and another is queued, while it waits.
    const started = queueLesson(x, 1)
    const queued = queueLesson(x, 2)
    expect(await h.runner.tick()).toBe(true)
    expect(loadBuild(h.db, started).state).toBe("building")
    const rowsBefore = h.db.select().from(build).all().length

    gate.resolve()
    await held
    expect(await deleting).toEqual({ ok: true })
    expect(settled.map((s) => [s.id, s.state, s.rows]).sort()).toEqual(
      [
        [queued, "cancelled", rowsBefore],
        [started, "cancelled", rowsBefore],
      ].sort()
    )
    expect(rowsNaming(idsOf(x).concat(queued, started))).toEqual({})
  }, 60_000)

  it(`fails, deleting nothing, when builds keep starting for ${MAX_DELETE_ROUNDS} rounds`, async () => {
    const x = await outlineCourse()
    let n = 0
    const runner: DeleteRunner = {
      ...recording().runner,
      async cancelAndSettle(id) {
        const r = await h.runner.cancelAndSettle(id)
        // A rebuild or a lesson queued again each time.
        queueLesson(x, 1 + (n++ % 2))
        return r
      },
    }
    queueLesson(x, 1)
    const before = rowsNaming([x.courseId]).lesson_progress
    expect(await deleteCourse(deps(runner), x.courseId)).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(n).toBe(MAX_DELETE_ROUNDS)
    expect(rowsNaming([x.courseId]).lesson_progress).toEqual(before)
    expect(readBuiltManifest(h.roots.built).map((e) => e.id)).toEqual([
      x.courseId,
    ])
  }, 60_000)

  it("deleted during a publication's commit, the course is published, then deleted, with no manifest entry or folder left", async () => {
    // The outline build's Publish waits behind a holder of the lock, so the
    // delete's cancel queues behind the commit.
    const gate = deferred()
    const atPublish = deferred()
    let held: Promise<unknown> | null = null
    h.close()
    useHarness(
      createHarness({
        publisher: (d) => {
          const publish = appPublisher(d)
          return (args) => {
            if (!args.target && !held) {
              held = withPublicationLock(d.roots.built, () => gate.promise)
              atPublish.resolve()
            }
            return publish(args)
          }
        },
      })
    )
    const r = h.submit("how-encryption-works")
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, r.buildId))
      .run()
    expect(await h.runner.tick()).toBe(true)
    const run = h.runner.tick()
    await atPublish.promise
    const { runner, settled } = recording()
    const deleting = deleteRequest(deps(runner), r.requestId)
    expect(await pending(deleting)).toBe(true)

    gate.resolve()
    expect(await deleting).toEqual({ ok: true })
    await run
    // The outline committed before the cancel could: it ended Done.
    expect(settled[0]).toMatchObject({ id: r.buildId, state: "done" })
    const courseId = settled[0].courseId!
    expect(courseId).toBeTruthy()
    expect(readBuiltManifest(h.roots.built)).toEqual([])
    expect(existsSync(join(h.roots.built, "courses", courseId))).toBe(false)
    expect(existsSync(join(h.sources, courseId))).toBe(false)
    expect(rowsNaming([r.requestId, r.buildId])).toEqual({})
    expect(filesNaming([r.requestId, r.buildId])).toEqual([])
  }, 60_000)
})

describe("a failed delete (FR-009)", () => {
  it("leaves every row and file in place when the manifest write fails, with the builds it cancelled still cancelled, and can be tried again", async () => {
    const x = await outlineCourse()
    const y = await fullCourse()
    seedLearner(x)
    seedLearner(y)
    const queued = queueLesson(x, 1)
    const courseFiles = () => ({
      course: files(join(h.roots.built, "courses", x.courseId)),
      store: files(join(h.sources, x.courseId)),
      manifest: readFileSync(join(h.roots.built, "published.json"), "utf8"),
    })
    const filesBefore = courseFiles()
    // Rows apart from the build the cancel ends.
    const otherRows = () => {
      const all = rows()
      for (const t of ["build", "build_activity", "build_notice"])
        all[t] = all[t].filter((r) => !r.includes(queued))
      return all
    }
    const before = otherRows()

    readOnly(h.roots.built)
    expect(await deleteCourse(deps(), x.courseId)).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(loadBuild(h.db, queued).state).toBe("cancelled")
    expect(otherRows()).toEqual(before)
    expect(courseFiles()).toEqual(filesBefore)

    chmodSync(h.roots.built, 0o755)
    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })
    expect(rowsNaming(idsOf(x).concat(queued))).toEqual({})
  }, 60_000)

  it("sweeps at the next start what a failed folder removal left", async () => {
    const x = await outlineCourse()
    // A workspace of one of its builds, left behind.
    const [outline] = idsOf(x).slice(2)
    const workspace = join(h.workspaces, outline)
    mkdirSync(join(workspace, "stages"), { recursive: true })
    readOnly(join(h.roots.built, "courses"))
    readOnly(h.sources)
    readOnly(h.workspaces)

    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })
    // The commit stands; the files could not all go.
    expect(readBuiltManifest(h.roots.built)).toEqual([])
    expect(existsSync(join(h.roots.built, "courses", x.courseId))).toBe(true)
    expect(existsSync(join(h.sources, x.courseId))).toBe(true)
    expect(existsSync(workspace)).toBe(true)

    for (const dir of locked.splice(0)) chmodSync(dir, 0o755)
    h.restart().start()
    await h.runner.stop()
    expect(existsSync(join(h.roots.built, "courses", x.courseId))).toBe(false)
    expect(existsSync(join(h.sources, x.courseId))).toBe(false)
    expect(existsSync(workspace)).toBe(false)
    expect(filesNaming([x.courseId, x.requestId, outline])).toEqual([])
  }, 60_000)
})

describe("sessions (plan: Sessions)", () => {
  /** Inserts an open session; at most one is open. */
  function openSession(values: Partial<typeof session.$inferInsert>) {
    const id = randomUUID()
    h.db
      .insert(session)
      .values({
        id,
        kind: "reviews_only",
        minutes: 15,
        courseId: null,
        reviewQueue: [],
        position: { unit: "reviews", index: 0 },
        startedAt: AT - 60_000,
        ...values,
      })
      .run()
    return id
  }
  const sessionRow = (id: string) =>
    h.db.select().from(session).where(eq(session.id, id)).get()

  it("keeps the other course's reviews of a mixed queue in order, and the session goes on", async () => {
    const x = await outlineCourse()
    const y = await fullCourse()
    seedLearner(x)
    seedLearner(y)
    const queue = [
      reviewOf(x, 0),
      reviewOf(y, 0),
      reviewOf(x, 1),
      reviewOf(y, 1),
      reviewOf(x, 2),
    ]
    const id = openSession({
      reviewQueue: queue,
      position: { unit: "reviews", index: 2 },
    })

    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })

    const row = sessionRow(id)!
    expect(row.reviewQueue).toEqual([reviewOf(y, 0), reviewOf(y, 1)])
    // It was at the deleted course's review: the next one left is Y's second.
    expect(row.position).toEqual({ unit: "reviews", index: 1 })
    expect(row.endedAt).toBeNull()

    const view = await getPlayerUnit(id)
    expect(view.unit).toMatchObject({ kind: "reviews", index: 1 })
    const unit = view.unit as {
      items: { courseId: string; conceptId: string }[]
    }
    expect(unit.items.map((i) => [i.courseId, i.conceptId])).toEqual([
      [y.courseId, reviewOf(y, 0).conceptId],
      [y.courseId, reviewOf(y, 1).conceptId],
    ])
    expect(
      await applyPlayerEvent(id, {
        id: randomUUID(),
        expected: view.expected,
        activeMs: 1000,
        event: {
          kind: "answer",
          answer: { kind: "rating", grade: "remembered" },
        },
      })
    ).toEqual({ ok: true })
  }, 60_000)

  it("keeps the answered review of the other course where the session is", async () => {
    const x = await outlineCourse()
    const y = await fullCourse()
    const queue = [reviewOf(x, 0), reviewOf(y, 0)]
    const answered = randomUUID()
    const id = openSession({
      reviewQueue: queue,
      position: { unit: "reviews", index: 1, answered },
    })
    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })
    expect(sessionRow(id)!.position).toEqual({
      unit: "reviews",
      index: 0,
      answered,
    })
  }, 60_000)
})

describe("through the session page (FR-009)", () => {
  /** A session on `c`'s Lesson 1 at its Read step, opened in a tab. */
  async function tabOnLesson(c: Built) {
    const { lesson } = c.course.lessons[0]
    h.db
      .update(lessonProgress)
      .set({
        position: { step: "read" },
        completedAt: null,
        completedDay: null,
      })
      .where(eq(lessonProgress.courseId, c.courseId))
      .run()
    const id = randomUUID()
    h.db
      .insert(session)
      .values({
        id,
        kind: "standard",
        minutes: 15,
        courseId: c.courseId,
        fromCourseId: c.courseId,
        reviewQueue: [],
        position: { unit: "lesson", lessonId: lesson.id },
        startedAt: AT - 60_000,
      })
      .run()
    return { id, view: await getPlayerUnit(id) }
  }

  const digestOf = async (p: Promise<unknown>) =>
    ((await p.catch((e: unknown) => e)) as { digest?: string }).digest ?? ""

  it("a second tab open on the course lands on Today at its next save and saves nothing", async () => {
    const x = await outlineCourse()
    const y = await fullCourse()
    seedLearner(x)
    seedLearner(y)
    const tab = await tabOnLesson(x)
    expect(tab.view.unit.kind).toBe("read")

    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })
    const before = rows()

    expect(
      await applyPlayerEvent(tab.id, {
        id: randomUUID(),
        expected: tab.view.expected,
        activeMs: 5000,
        event: { kind: "read-done" },
      })
    ).toEqual({ ok: false, stale: true })
    expect(await digestOf(getPlayerUnit(tab.id))).toMatch(
      /^NEXT_REDIRECT;[a-z]+;\/;/
    )
    expect(
      await exitPlayerSession(tab.id, {
        activeMs: 9000,
        drafts: [
          {
            key: `recall:${x.courseId}:${x.course.lessons[0].lesson.id}`,
            text: "late",
            updatedAt: AT,
          },
        ],
      })
    ).toEqual({ leaveTo: "/" })
    expect(rows()).toEqual(before)
  }, 60_000)

  it("drops a draft or note sent afterwards, and an Undo of a note deleted before", async () => {
    const x = await outlineCourse()
    const y = await fullCourse()
    seedLearner(x)
    seedLearner(y)
    const note = h.db
      .select({ id: answerNote.id })
      .from(answerNote)
      .where(eq(answerNote.courseId, x.courseId))
      .get()!
    await removeNote({ id: note.id })

    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })
    const before = rows()

    const { lesson } = x.course.lessons[0]
    await saveDraftText({
      key: `short:${x.courseId}:${lesson.exercises[0].id}`,
      text: "late",
      updatedAt: AT,
    })
    await expect(
      insertNote({
        courseId: x.courseId,
        keyQuestionId: x.course.course.keyQuestions[0].id,
        text: "late",
      })
    ).rejects.toThrow(/No course/)
    await expect(reinsertNote({ id: note.id })).rejects.toThrow(
      /cannot be restored/
    )
    expect(rows()).toEqual(before)
    // The other course still takes them.
    await saveDraftText({
      key: `recall:${y.courseId}:${y.course.lessons[0].lesson.id}`,
      text: "kept",
      updatedAt: AT,
    })
    expect(
      h.db.select().from(draft).where(eq(draft.text, "kept")).all()
    ).toHaveLength(1)
  }, 60_000)
})

describe("a backup taken before (FR-009)", () => {
  it("restores the course", async () => {
    const x = await outlineCourse()
    seedLearner(x)
    const root = mkdtempSync(join(tmpdir(), "plato-delete-"))
    scratch.push(root)
    const dest = join(root, "backup")
    backup(h.dbPath, h.roots.built, dest)
    const learner = rowsNaming([x.courseId])

    expect(await deleteCourse(deps(), x.courseId)).toEqual({ ok: true })
    expect(rowsNaming([x.courseId])).toEqual({})

    // `db:restore`, then a start, into another data folder.
    const data = join(root, "restored")
    const dbPath = join(data, "plato.db")
    const builtDir = join(data, "built")
    stageRestore(dest, dbPath, migrationsFolder, new Date(), builtDir)
    expect(
      applyPendingRestore(dbPath, { migrationsFolder, builtDir })
    ).toMatchObject({ status: "restored", courses: 1 })
    await h.runner.stop()
    h.close()
    useHarness(createHarness({}, undefined, data))
    expect(readBuiltManifest(h.roots.built).map((e) => e.id)).toEqual([
      x.courseId,
    ])
    expect(existsSync(join(h.sources, x.courseId))).toBe(true)
    const restored = rowsNaming([x.courseId])
    for (const t of [
      "lesson_progress",
      "guess_answer",
      "attempt",
      "concept_schedule",
      "answer_note",
      "draft",
      "session",
    ])
      expect(restored[t], t).toEqual(learner[t])
    expect(
      h.db
        .select()
        .from(courseRequest)
        .where(eq(courseRequest.id, x.requestId))
        .all()
    ).toHaveLength(1)
    expect(
      statSync(join(h.roots.built, "courses", x.courseId)).isDirectory()
    ).toBe(true)
  }, 60_000)
})
