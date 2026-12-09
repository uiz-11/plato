// Lesson and checkpoint builds in the app (v1.2 T006; decisions D38–D46): the
// outline publishes with its store and queues Lesson 1, lessons publish into
// their course, and Plato queues what follows. Driven through the runner with
// the fixture model, as a learner's builds run.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { asc, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyEvent, loadBuild } from "@/lib/builder/store"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { build, lessonProgress } from "@/lib/db/schema"
import { partStatus } from "@/lib/engine/status"
import { createHarness, type Harness } from "@/test/runner"

import {
  queueOnLessonStart,
  queueReadyCheckpoints,
  queuePartByHand,
} from "./follow"
import { appPublisher, readBuiltManifest } from "./publication"
import { enqueuePartBuild } from "./queue"
import { buildPart, type ActionDeps } from "./requests"

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(() => h.close())

const FIXTURE = "how-encryption-works"

/** Every build, oldest first. */
function builds() {
  return h.db.select().from(build).orderBy(asc(build.seq)).all()
}

function partBuild(kind: "lesson" | "checkpoint", id: string) {
  return builds()
    .filter((b) => b.targetKind === kind && b.targetId === id)
    .at(-1)
}

/** Submits a request as a new outline build (D38) and runs the queue. */
async function outlinePublished(): Promise<{
  requestId: string
  courseId: string
}> {
  const r = h.submit(FIXTURE)
  h.db
    .update(build)
    .set({ targetKind: "outline" })
    .where(eq(build.id, r.buildId))
    .run()
  await h.drain()
  const b = loadBuild(h.db, r.buildId)
  expect([b.state, b.targetKind]).toEqual(["done", "outline"])
  return { requestId: r.requestId, courseId: b.courseId! }
}

function course(courseId: string): LoadedCourse {
  const entry = readBuiltManifest(h.roots.built).find((e) => e.id === courseId)
  return loadCourseDir(
    join(h.roots.built, "courses", courseId),
    entry!,
    h.roots.built,
    "built"
  )
}

const live = (courseId: string, ...path: string[]) =>
  join(h.roots.built, "courses", courseId, ...path)

function listed(courseId: string): string[] {
  return (
    JSON.parse(readFileSync(live(courseId, "built.json"), "utf8")) as {
      built: { kind: string; id: string }[]
    }
  ).built.map((t) => `${t.kind}:${t.id}`)
}

function status(courseId: string, kind: "lesson" | "checkpoint", id: string) {
  return partStatus(course(courseId), kind, id, builds()).status
}

/** Records `lessonId` as started, as the player's first entry does. */
function started(courseId: string, lessonId: string) {
  h.db
    .insert(lessonProgress)
    .values({ courseId, lessonId, updatedAt: h.clock.t })
    .onConflictDoNothing()
    .run()
}

/** The learner enters `lessonId` (D44(a)), as the player does. */
function enter(courseId: string, lessonId: string, registrationId = "r1") {
  h.db.transaction((tx) => {
    tx.insert(lessonProgress)
      .values({ courseId, lessonId, updatedAt: h.clock.t })
      .onConflictDoNothing()
      .run()
    queueOnLessonStart(
      tx,
      course(courseId),
      lessonId,
      registrationId,
      h.clock.t
    )
  })
}

/** A build of `lessonId` whose Write fails three times: it ends Not built. */
async function failLesson(courseId: string, lessonId: string) {
  const id = buildPart(actions(), courseId, "lesson", lessonId)
  if (!id.ok) throw new Error(id.reason)
  applyEvent(h.db, id.buildId, { type: "start" }, h.clock.t)
  for (let i = 0; i < 3; i++)
    applyEvent(
      h.db,
      id.buildId,
      { type: "gate_failed", reason: "The lesson cites no source" },
      h.clock.t
    )
  expect(loadBuild(h.db, id.buildId).state).toBe("not_built")
}

/** *Try again* (FR-006, T007): a new build of a lesson that is Not built. */
function tryAgain(courseId: string, lessonId: string): string {
  return enqueuePartBuild(
    h.db,
    {
      course: course(courseId),
      kind: "lesson",
      targetId: lessonId,
      registrationId: "r1",
    },
    h.clock.t
  )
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
      cancel: (id) => h.runner.cancel(id),
      carryWorkspace: () => false,
      dropWorkspace: () => {},
    },
    catalog: () => ({ published: [], notBuilt: [] }),
    now: () => h.clock.t,
    course: (id) => course(id),
  }
}

describe("publishing the outline (FR-002, FR-009, D39)", () => {
  it("moves its outline and sources into the store, deletes the workspace and queues Lesson 1", async () => {
    const r = h.submit(FIXTURE)
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, r.buildId))
      .run()
    await h.drain()
    const { courseId } = loadBuild(h.db, r.buildId)
    const store = join(h.sources, courseId!)
    expect(existsSync(join(store, "stages", "sources.json"))).toBe(true)
    expect(existsSync(join(h.workspaces, r.buildId))).toBe(false)
    // The outline's last transaction queued Lesson 1, which then ran.
    const first = course(courseId!).course.modules[0].lessons[0]
    const lesson1 = partBuild("lesson", first)!
    expect(lesson1.seq).toBeGreaterThan(
      builds().find((b) => b.id === r.buildId)!.seq
    )
    expect(lesson1.registrationId).toBe("r1")
  }, 60_000)
})

describe("lesson publication (D40)", () => {
  it("lists Lesson 1 in built.json with its figures and keeps its passages in the store", async () => {
    const { courseId } = await outlinePublished()
    const first = course(courseId).course.modules[0].lessons[0]
    expect(listed(courseId)).toEqual([`lesson:${first}`])
    expect(existsSync(live(courseId, "lessons", `${first}.md`))).toBe(true)
    expect(
      existsSync(join(h.sources, courseId, "passages", `${first}.json`))
    ).toBe(true)
    expect(partBuild("lesson", first)!.state).toBe("done")
  }, 60_000)

  it("refuses a lesson that breaks the course's checks and leaves the course unchanged", async () => {
    const { courseId } = await outlinePublished()
    const c = course(courseId)
    const second = c.course.modules[0].lessons[1]
    const before = readFileSync(live(courseId, "built.json"), "utf8")
    // The live course changes under the build: its outline loses a source the
    // new lesson cites, so the course with the lesson added fails its checks.
    h.restart({
      publisher: (deps) => {
        const real = appPublisher(deps)
        return async (c) => {
          // The lesson is no longer in the live outline.
          const yaml = live(courseId, "course.yaml")
          writeFileSync(
            yaml,
            readFileSync(yaml, "utf8").replaceAll(second, `${second}-gone`)
          )
          return real(c)
        }
      },
    })
    queuePartByHand(h.db, c, "lesson", second, "r1", h.clock.t)
    await h.drain()
    expect(partBuild("lesson", second)!.state).toBe("not_built")
    expect(readFileSync(live(courseId, "built.json"), "utf8")).toBe(before)
    expect(existsSync(live(courseId, "lessons", `${second}.md`))).toBe(false)
  }, 60_000)
})

describe("queuing when a lesson starts (FR-003, D44(a))", () => {
  it("queues Lesson N+1 only if it is Planned", async () => {
    const { courseId } = await outlinePublished()
    const [first, second] = course(courseId).course.modules[0].lessons
    enter(courseId, first)
    const queued = partBuild("lesson", second)!
    expect(queued.state).toBe("queued")
    // Entering again queues nothing more: Lesson 2 is not Planned now.
    enter(courseId, first)
    expect(
      builds().filter((b) => b.targetKind === "lesson" && b.targetId === second)
    ).toHaveLength(1)
  }, 60_000)

  it("queues nothing and raises nothing when the connection cannot build", async () => {
    const { courseId } = await outlinePublished()
    const [first, second] = course(courseId).course.modules[0].lessons
    const n = builds().length
    expect(
      buildPart(
        {
          ...actions(),
          connection: {
            status: () => ({
              state: "connected",
              active: { id: "r1", usageLimited: true },
            }),
            clearUsageLimit: () => {},
          },
        },
        courseId,
        "lesson",
        second
      )
    ).toEqual({ ok: false, reason: "connection" })
    expect(builds()).toHaveLength(n)
    expect(status(courseId, "lesson", first)).toBe("built")
  }, 60_000)
})

describe("cancelling a lesson build (FR-007)", () => {
  it("returns it to Planned", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    const r = buildPart(actions(), courseId, "lesson", second)
    if (!r.ok) throw new Error(r.reason)
    expect(status(courseId, "lesson", second)).toBe("queued")
    expect(await h.runner.cancel(r.buildId)).toEqual({ cancelled: true })
    expect(status(courseId, "lesson", second)).toBe("planned")
  }, 60_000)

  it("returns it to its previous Not built reason", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    await failLesson(courseId, second)
    expect(status(courseId, "lesson", second)).toBe("not_built")
    const reason = partBuild("lesson", second)!.notBuiltReason
    // Not Planned: neither buildPart nor the queuing rules retry a failure.
    expect(buildPart(actions(), courseId, "lesson", second)).toEqual({
      ok: false,
      reason: "not_planned",
    })
    const retry = tryAgain(courseId, second)
    expect(status(courseId, "lesson", second)).toBe("queued")
    expect(await h.runner.cancel(retry)).toEqual({ cancelled: true })
    expect(partStatus(course(courseId), "lesson", second, builds())).toEqual({
      status: "not_built",
      buildId: expect.any(String),
      reason,
    })
  }, 60_000)
})

describe("checkpoints (FR-003, D44(b), D44(c))", () => {
  /** Builds every lesson of the first module by hand, then returns its id. */
  async function moduleBuilt(courseId: string): Promise<string> {
    const m = course(courseId).course.modules[0]
    for (const id of m.lessons)
      if (status(courseId, "lesson", id) === "planned") {
        buildPart(actions(), courseId, "lesson", id)
        await h.drain()
      }
    return m.id
  }

  it("is queued when the module's last lesson starts after every lesson is built", async () => {
    const { courseId } = await outlinePublished()
    const m = await moduleBuilt(courseId)
    const lessons = course(courseId).course.modules[0].lessons
    expect(partBuild("checkpoint", m)).toBeUndefined()
    enter(courseId, lessons.at(-1)!)
    expect(partBuild("checkpoint", m)!.state).toBe("queued")
  }, 60_000)

  it("is queued when the module's last lesson to be built publishes after the last lesson started", async () => {
    const { courseId } = await outlinePublished()
    const lessons = course(courseId).course.modules[0].lessons
    const m = course(courseId).course.modules[0].id
    // The learner reaches the last lesson while an earlier one is unbuilt.
    started(courseId, lessons.at(-1)!)
    for (const id of lessons.slice(1, -1).concat(lessons.at(-1)!))
      if (status(courseId, "lesson", id) === "planned") {
        buildPart(actions(), courseId, "lesson", id)
        await h.drain()
      }
    expect(partBuild("checkpoint", m)).toBeDefined()
  }, 60_000)

  it("is queued once a lesson that failed earlier is built later", async () => {
    const { courseId } = await outlinePublished()
    const lessons = course(courseId).course.modules[0].lessons
    const m = course(courseId).course.modules[0].id
    started(courseId, lessons.at(-1)!)
    await failLesson(courseId, lessons[1])
    await moduleBuilt(courseId)
    // Every other lesson is built and the last one started, but one failed.
    expect(status(courseId, "lesson", lessons[1])).toBe("not_built")
    expect(partBuild("checkpoint", m)).toBeUndefined()
    tryAgain(courseId, lessons[1])
    await h.drain()
    expect(status(courseId, "lesson", lessons[1])).toBe("built")
    expect(partBuild("checkpoint", m)!.state).not.toBe("cancelled")
  }, 60_000)

  it("is not queued again on its own after the learner cancels it, but can be by hand", async () => {
    const { courseId } = await outlinePublished()
    const m = await moduleBuilt(courseId)
    const lessons = course(courseId).course.modules[0].lessons
    enter(courseId, lessons.at(-1)!)
    expect(await h.runner.cancel(partBuild("checkpoint", m)!.id)).toEqual({
      cancelled: true,
    })
    // A session start checks again: a cancelled checkpoint stays Planned.
    h.db.transaction((tx) =>
      queueReadyCheckpoints(tx, course(courseId), [m], "r1", h.clock.t)
    )
    expect(partBuild("checkpoint", m)!.state).toBe("cancelled")
    expect(buildPart(actions(), courseId, "checkpoint", m)).toMatchObject({
      ok: true,
    })
  }, 60_000)

  it("cannot be queued by hand before its module is built", async () => {
    const { courseId } = await outlinePublished()
    const m = course(courseId).course.modules[0].id
    expect(buildPart(actions(), courseId, "checkpoint", m)).toEqual({
      ok: false,
      reason: "not_planned",
    })
    expect(partBuild("checkpoint", m)).toBeUndefined()
  }, 60_000)
})

describe("the store once the course is complete (D21, D40)", () => {
  it("is removed after the last lesson or checkpoint is listed", async () => {
    const { courseId } = await outlinePublished()
    const c = course(courseId)
    for (const m of c.course.modules) {
      for (const id of m.lessons)
        if (status(courseId, "lesson", id) === "planned") {
          buildPart(actions(), courseId, "lesson", id)
          await h.drain()
        }
      expect(existsSync(join(h.sources, courseId))).toBe(true)
      buildPart(actions(), courseId, "checkpoint", m.id)
      await h.drain()
    }
    expect(listed(courseId)).toHaveLength(
      c.outline.length + c.course.modules.length
    )
    expect(existsSync(join(h.sources, courseId))).toBe(false)
  }, 120_000)
})
