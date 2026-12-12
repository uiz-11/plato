import { randomUUID } from "node:crypto"
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { migrate as applyMigrations } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyEvent, createBuild, loadBuild } from "@/lib/builder/store"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { openDb } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { build, buildStage, courseRequest } from "@/lib/db/schema"
import { partStatus } from "@/lib/engine/status"
import { createTestDb } from "@/test/db"
import { CHECKPOINTS, LESSONS, PARTIAL_ID, partialRoot } from "@/test/partial"

import {
  BuildAlreadyActive,
  enqueueBuild,
  enqueuePartBuild,
  frontOfQueue,
  NothingToBuild,
} from "./queue"

// Build targets and their queue (v1.2 T002; decisions D13–D19).

let t: ReturnType<typeof createTestDb>
const roots: string[] = []
beforeEach(() => {
  t = createTestDb()
})
afterEach(() => {
  t.close()
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

const [first, second, third] = LESSONS.map((l) => l.id)
const moduleId = CHECKPOINTS[0].id

function request() {
  const id = randomUUID()
  t.db.insert(courseRequest).values({ id, text: "x", createdAt: 1 }).run()
  return id
}

/** The fixture outline with `first` built, published for `requestId`. */
function outlineCourse(requestId: string): LoadedCourse {
  const root = partialRoot([LESSONS[0]])
  roots.push(root)
  return loadCourseDir(
    join(root, "courses", PARTIAL_ID),
    { id: PARTIAL_ID, requestId, publishedAt: "2026-12-01T00:00:00Z" },
    root,
    "built"
  )
}

const add = (
  course: LoadedCourse,
  targetId: string,
  kind: "lesson" | "checkpoint" = "lesson"
) =>
  enqueuePartBuild(
    t.db,
    { course, kind, targetId, registrationId: null as unknown as string },
    2
  )

const rows = () => t.db.select().from(build).orderBy(build.seq).all()

describe("queuing lessons and checkpoints", () => {
  it("queues two lessons while one runs, each with its target", () => {
    const course = outlineCourse(request())
    const running = add(course, second)
    applyEvent(t.db, running, { type: "start" }, 3)
    add(course, third)
    add(course, moduleId, "checkpoint")
    expect(
      rows().map((b) => [b.targetKind, b.targetId, b.state, b.courseId])
    ).toEqual([
      ["lesson", second, "building", PARTIAL_ID],
      ["lesson", third, "queued", PARTIAL_ID],
      ["checkpoint", moduleId, "queued", PARTIAL_ID],
    ])
    // A part has no Key questions, Scope or Research to run.
    expect(loadBuild(t.db, running).stage).toBe("write")
  })

  it("refuses a second active build of one lesson, not a retry", () => {
    const course = outlineCourse(request())
    const id = add(course, second)
    expect(() => add(course, second)).toThrow(BuildAlreadyActive)
    applyEvent(t.db, id, { type: "cancel" }, 3)
    add(course, second)
  })

  it("keeps one active build making a request's course", () => {
    const requestId = request()
    enqueueBuild(t.db, { requestId, registrationId: null as never }, 1)
    expect(() =>
      enqueueBuild(
        t.db,
        { requestId, registrationId: null as never, targetKind: "outline" },
        2
      )
    ).toThrow(BuildAlreadyActive)
  })

  it("refuses a built, unknown or complete course's part", () => {
    const course = outlineCourse(request())
    expect(() => add(course, first)).toThrow(NothingToBuild)
    expect(() => add(course, "nope")).toThrow(NothingToBuild)
    expect(() => add(course, second, "checkpoint")).toThrow(NothingToBuild)
    const whole = loadCourseDir(
      join("e2e/fixtures/content/courses", PARTIAL_ID),
      {
        id: PARTIAL_ID,
        requestId: request(),
        publishedAt: "2026-12-01T00:00:00Z",
      },
      "e2e/fixtures/content"
    )
    // A v1 course holds every part, so none is queued or shows a status.
    expect(() => add(whole, second)).toThrow(NothingToBuild)
    expect(partStatus(whole, "lesson", second, [])).toEqual({
      status: "built",
    })
    expect(partStatus(whole, "checkpoint", moduleId, [])).toEqual({
      status: "built",
    })
    expect(rows()).toEqual([])
  })
})

describe("the build status of a lesson", () => {
  it("follows its newest build that is not cancelled (D17)", () => {
    const course = outlineCourse(request())
    const status = () => partStatus(course, "lesson", second, rows())
    expect(partStatus(course, "lesson", first, rows())).toEqual({
      status: "built",
    })
    expect(status()).toEqual({ status: "planned" })

    const failed = add(course, second)
    expect(status()).toEqual({ status: "queued", buildId: failed })
    applyEvent(t.db, failed, { type: "start" }, 3)
    expect(status()).toEqual({ status: "building", buildId: failed })
    applyEvent(t.db, failed, { type: "pause", reason: "usage_limit" }, 4)
    expect(status()).toEqual({ status: "paused", buildId: failed })
    applyEvent(t.db, failed, { type: "continue" }, 5)
    for (let i = 0; i < 3; i++)
      applyEvent(t.db, failed, { type: "gate_failed", reason: "Bad" }, 6 + i)
    const notBuilt = { status: "not_built", buildId: failed, reason: "Bad" }
    expect(status()).toEqual(notBuilt)

    // Cancelling a retry restores the earlier reason (FR-007).
    const retry = add(course, second)
    applyEvent(t.db, retry, { type: "cancel" }, 10)
    expect(status()).toEqual(notBuilt)

    // *Done* but not listed, as after a restore: *Planned* again.
    t.db
      .insert(build)
      .values({
        ...rows()[0],
        id: "done",
        seq: 99,
        queueOrder: null, // an ended build, as after a restore
        state: "done",
        notBuiltReason: null,
      })
      .run()
    expect(status()).toEqual({ status: "planned" })
  })
})

describe("one part's status among other builds", () => {
  it("ignores another lesson's, kind's and course's builds", () => {
    const course = outlineCourse(request())
    const lesson = add(course, second)
    const checkpoint = add(course, moduleId, "checkpoint")
    // Another course, whose lesson has the same id.
    const elsewhere = add(
      { ...outlineCourse(request()), id: "another-course" },
      third
    )
    const of = (kind: "lesson" | "checkpoint", id: string) =>
      partStatus(course, kind, id, rows())
    expect(of("lesson", second)).toEqual({ status: "queued", buildId: lesson })
    expect(of("checkpoint", moduleId)).toEqual({
      status: "queued",
      buildId: checkpoint,
    })
    expect(of("lesson", third)).toEqual({ status: "planned" })
    expect(of("lesson", moduleId)).toEqual({ status: "planned" })
    expect(elsewhere).toBeTruthy()
  })
})

describe("every kind in queue order (D19, D38)", () => {
  it("takes lesson and outline builds at the front like any other", () => {
    const course = outlineCourse(request())
    const lesson = add(course, second)
    expect(frontOfQueue(t.db)!.id).toBe(lesson)
    t.db
      .update(build)
      .set({ state: "cancelled", finishedAt: 3 })
      .where(eq(build.id, lesson))
      .run()
    const outline = enqueueBuild(
      t.db,
      {
        requestId: request(),
        registrationId: null as never,
        targetKind: "outline",
      },
      3
    )
    expect(frontOfQueue(t.db)!.id).toBe(outline)
  })
})

describe("migration 0009 on a v1.1 database", () => {
  const all = join(process.cwd(), "lib/db/migrations")

  /** A database migrated only as far as v1.1 (0008). */
  function v11() {
    const dir = mkdtempSync(join(tmpdir(), "plato-v11-"))
    roots.push(dir)
    cpSync(all, join(dir, "migrations"), { recursive: true })
    const journal = join(dir, "migrations/meta/_journal.json")
    const data = JSON.parse(readFileSync(journal, "utf8"))
    data.entries = data.entries.filter((e: { idx: number }) => e.idx <= 8)
    writeFileSync(journal, JSON.stringify(data))
    const db = openDb(join(dir, "plato.db"))
    applyMigrations(db, { migrationsFolder: join(dir, "migrations") })
    return db
  }

  type Old = [
    id: string,
    origin: "app" | "operator",
    state: string,
    stage: string,
    startedAt: number | null,
  ]

  const OLD: Old[] = [
    ["queued-new", "app", "queued", "key_questions", null],
    ["queued-research", "app", "queued", "research", null],
    ["queued-write", "app", "queued", "write", null],
    ["paused-unstarted", "app", "paused", "key_questions", null],
    ["paused-started", "app", "paused", "scope", 5],
    ["done", "app", "done", "publish", 5],
    ["failed", "app", "not_built", "key_questions", 5],
    ["operator", "operator", "queued", "key_questions", null],
  ]

  it("makes outline builds of those with nothing spent on lessons", () => {
    const db = v11()
    const run = (query: string, ...values: unknown[]) =>
      db.$client.prepare(query).run(...values)
    OLD.forEach(([id, origin, state, stage, startedAt], i) => {
      run(
        "INSERT INTO course_request (id, text, created_at) VALUES (?, 'x', 1)",
        `r-${id}`
      )
      run(
        `INSERT INTO build (id, seq, request_id, origin, state, stage, started_at,
          pause_reason, not_built_reason, course_id, finished_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
        id,
        i + 1,
        `r-${id}`,
        origin,
        state,
        stage,
        startedAt,
        state === "paused" ? "access_lost" : null,
        state === "not_built" ? "Bad" : null,
        state === "done" ? "a-course" : null,
        state === "done" || state === "not_built" ? 9 : null
      )
      run(
        "INSERT INTO build_stage (build_id, stage, updated_at) VALUES (?, 'scope', 1)",
        id
      )
    })

    migrate(db) // every migration, the way the app applies them

    const kinds = Object.fromEntries(
      db
        .select()
        .from(build)
        .all()
        .map((b) => [b.id, b.targetKind])
    )
    expect(kinds).toEqual({
      "queued-new": "outline",
      "queued-research": "outline",
      "queued-write": "course",
      "paused-unstarted": "outline",
      "paused-started": "course",
      done: "course",
      failed: "course",
      operator: "course",
    })
    // The history stays: the table is not rebuilt (D14).
    expect(db.select().from(buildStage).all()).toHaveLength(OLD.length)
    // The operator's database still queues whole courses.
    db.insert(courseRequest)
      .values({ id: "r-new", text: "x", createdAt: 1 })
      .run()
    createBuild(db, { id: "new", requestId: "r-new", origin: "operator" }, 1)
    expect(
      db.select().from(build).where(eq(build.id, "new")).get()!.targetKind
    ).toBe("course")
    db.$client.close()
  })
})
