// Lesson and checkpoint builds in the app (v1.2 T006; decisions D38–D46): the
// outline publishes with its store and queues Lesson 1, lessons publish into
// their course, and Plato queues what follows. Driven through the runner with
// the fixture model, as a learner's builds run.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, asc, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyEvent, loadBuild } from "@/lib/builder/store"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { backup } from "@/lib/db/files"
import {
  build,
  buildStage,
  conceptSchedule,
  lessonProgress,
} from "@/lib/db/schema"
import { partStatus } from "@/lib/engine/status"
import { createHarness, type Harness } from "@/test/runner"

import {
  queueOnLessonEntry,
  queueReadyCheckpoints,
  queuePartByHand,
} from "./follow"
import { claimNotices } from "./notices"
import { partLabel, partProgress, type PartNamer } from "./part-label"
import { appPublisher, readBuiltManifest } from "./publication"
import { enqueuePartBuild } from "./queue"
import { buildPart, tryAgain, type ActionDeps } from "./requests"
import { buildDetail } from "./view"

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

/**
 * The learner enters `lessonId`, as the player does (D44): the first entry
 * starts it and queues the next lesson; every entry checks the checkpoints.
 */
function enter(courseId: string, lessonId: string, registrationId = "r1") {
  h.db.transaction((tx) => {
    const first = !tx
      .select({ id: lessonProgress.lessonId })
      .from(lessonProgress)
      .where(
        and(
          eq(lessonProgress.courseId, courseId),
          eq(lessonProgress.lessonId, lessonId)
        )
      )
      .get()
    tx.insert(lessonProgress)
      .values({ courseId, lessonId, updatedAt: h.clock.t })
      .onConflictDoNothing()
      .run()
    queueOnLessonEntry(
      tx,
      course(courseId),
      lessonId,
      first,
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

/** A new build of a lesson that is Not built, queued directly. */
function requeue(courseId: string, lessonId: string): string {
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
      wakeRetry: () => {},
      cancel: (id) => h.runner.cancel(id),
      carryWorkspace: () => false,
      dropWorkspace: () => {},
      replace: () => Promise.resolve({ cancelled: false, reason: "ended" }),
    },
    catalog: () => ({ published: [] }),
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

  it("does not queue Lesson N+1 again when the learner cancelled it and comes back to Lesson N", async () => {
    const { courseId } = await outlinePublished()
    const [first, second] = course(courseId).course.modules[0].lessons
    enter(courseId, first)
    expect(await h.runner.cancel(partBuild("lesson", second)!.id)).toEqual({
      cancelled: true,
    })
    enter(courseId, first)
    expect(partBuild("lesson", second)!.state).toBe("cancelled")
    expect(status(courseId, "lesson", second)).toBe("planned")
    // Building it is still the learner's choice.
    expect(buildPart(actions(), courseId, "lesson", second).ok).toBe(true)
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
    const retry = requeue(courseId, second)
    expect(status(courseId, "lesson", second)).toBe("queued")
    expect(await h.runner.cancel(retry)).toEqual({ cancelled: true })
    expect(partStatus(course(courseId), "lesson", second, builds())).toEqual({
      status: "not_built",
      buildId: expect.any(String),
      reason,
      stage: expect.any(String),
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
    requeue(courseId, lessons[1])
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

/**
 * A publisher that stops the process once, while publishing `target`: before
 * the listing, having moved the lesson's files in, or right after it. The
 * build stays _Building_ at Publish, as after a crash.
 */
function stopping(at: "before" | "after", courseId: string, target: string) {
  let once = true
  return (deps: Parameters<typeof appPublisher>[0]) => {
    const real = appPublisher(deps)
    return async (c: Parameters<ReturnType<typeof appPublisher>>[0]) => {
      if (!once || c.target?.id !== target) return real(c)
      once = false
      if (at === "after") await real(c)
      else
        for (const ext of ["yaml", "md"])
          cpSync(
            join(c.root, "courses", courseId, "lessons", `${target}.${ext}`),
            live(courseId, "lessons", `${target}.${ext}`)
          )
      void h.runner.stop()
      throw new Error("The process stopped")
    }
  }
}

const timesListed = (courseId: string, id: string) =>
  listed(courseId).filter((t) => t === `lesson:${id}`).length

describe("a restart during lesson publication (D40, D41)", () => {
  it("before the listing publishes the lesson once, from its kept workspace", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    h.restart({ publisher: stopping("before", courseId, second) })
    buildPart(actions(), courseId, "lesson", second)
    await h.drain()
    const b = partBuild("lesson", second)!
    expect([b.state, b.stage]).toEqual(["building", "publish"])
    expect(existsSync(live(courseId, "lessons", `${second}.md`))).toBe(true)
    expect(timesListed(courseId, second)).toBe(0)

    h.restart()
    h.runner.recover()
    // Its build may still commit, so its files stay.
    expect(existsSync(live(courseId, "lessons", `${second}.md`))).toBe(true)
    await h.drain()
    expect(partBuild("lesson", second)!.state).toBe("done")
    expect(timesListed(courseId, second)).toBe(1)
  }, 60_000)

  it("after the listing completes the build as Done, listed once", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    h.restart({ publisher: stopping("after", courseId, second) })
    buildPart(actions(), courseId, "lesson", second)
    await h.drain()
    expect(partBuild("lesson", second)!.state).toBe("building")
    expect(timesListed(courseId, second)).toBe(1)

    h.restart()
    expect(h.runner.recover().completed).toEqual([
      partBuild("lesson", second)!.id,
    ])
    expect(partBuild("lesson", second)!.state).toBe("done")
    expect(timesListed(courseId, second)).toBe(1)
  }, 60_000)

  it("cancelled after a stop, leaves nothing behind, and a new build of the lesson publishes", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    h.restart({ publisher: stopping("before", courseId, second) })
    buildPart(actions(), courseId, "lesson", second)
    await h.drain()
    h.restart()
    const stopped = partBuild("lesson", second)!.id
    expect(await h.runner.cancel(stopped)).toEqual({ cancelled: true })
    expect(existsSync(live(courseId, "lessons", `${second}.md`))).toBe(false)
    expect(status(courseId, "lesson", second)).toBe("planned")

    // The old build's clean-up never removes what the new one publishes.
    expect(buildPart(actions(), courseId, "lesson", second).ok).toBe(true)
    await h.drain()
    expect(timesListed(courseId, second)).toBe(1)
    expect(existsSync(live(courseId, "lessons", `${second}.md`))).toBe(true)
  }, 60_000)
})

describe("reports on other lessons (D35, D43)", () => {
  it("reach the course's audit before the workspace goes, also after a stop in between, and stay when the lesson later publishes", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    await failLesson(courseId, second)
    const failed = partBuild("lesson", second)!.id
    // The build ended, but the process stopped before its workspace was
    // cleaned up: its reports are still only there.
    const report = join(
      "courses",
      courseId,
      "_audit",
      `lesson-${second}`,
      `errors-${failed}.yaml`
    )
    mkdirSync(join(h.workspaces, failed, report, ".."), { recursive: true })
    const first = course(courseId).course.modules[0].lessons[0]
    writeFileSync(
      join(h.workspaces, failed, report),
      `errors:\n  - lesson: ${first}\n    passage: A passage\n    issue: It is wrong\n`
    )

    h.restart()
    h.runner.recover()
    expect(existsSync(join(h.roots.built, report))).toBe(true)
    expect(existsSync(join(h.workspaces, failed))).toBe(false)

    const retry = requeue(courseId, second)
    // A report that reaches the live folder after the retry copied the
    // course: publication merges the audit folder and keeps it (D40).
    const late = report.replace(`errors-${failed}`, "errors-late")
    h.hook.fn = (_n, _task, buildId) => {
      if (buildId === retry && !existsSync(join(h.roots.built, late)))
        cpSync(join(h.roots.built, report), join(h.roots.built, late))
    }
    await h.drain()
    h.hook.fn = null
    expect(status(courseId, "lesson", second)).toBe("built")
    expect(existsSync(join(h.roots.built, report))).toBe(true)
    expect(existsSync(join(h.roots.built, late))).toBe(true)
  }, 60_000)
})

describe("backup, restore and upgrade (FR-009, D46)", () => {
  it("restores a partial course that builds its next lesson, and a lesson queued at the backup as Planned", async () => {
    const { requestId, courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    const queued = buildPart(actions(), courseId, "lesson", second)
    expect(queued.ok).toBe(true)
    const dir = mkdtempSync(join(tmpdir(), "plato-t006-"))
    const dest = join(dir, "backup")
    backup(h.dbPath, h.roots.built, dest)
    h.close()

    h = createHarness({}, dest)
    h.adopt(requestId, FIXTURE)
    try {
      // Active builds are not backed up: the queued lesson is Planned again.
      expect(status(courseId, "lesson", second)).toBe("planned")
      expect(buildPart(actions(), courseId, "lesson", second).ok).toBe(true)
      await h.drain()
      expect(status(courseId, "lesson", second)).toBe("built")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it("keeps a queued lesson build across a restart on the same data and finishes it", async () => {
    const { courseId } = await outlinePublished()
    const second = course(courseId).course.modules[0].lessons[1]
    buildPart(actions(), courseId, "lesson", second)
    h.restart()
    h.runner.recover()
    expect(partBuild("lesson", second)!.state).toBe("queued")
    await h.drain()
    expect(partBuild("lesson", second)!.state).toBe("done")
  }, 60_000)
})

describe("a lesson build in lesson wording (D45)", () => {
  it("is named by its target on the build page and in its notice, with its own stages and progress", async () => {
    const { courseId } = await outlinePublished()
    const c = course(courseId)
    const first = c.course.modules[0].lessons[0]
    const id = partBuild("lesson", first)!.id
    const name: PartNamer = (cid, kind, target) =>
      partLabel(course(cid), kind, target)
    const label = `Lesson 1: ${c.outline.find((l) => l.id === first)!.title}`

    const detail = buildDetail(h.db, id, h.clock.t, 0, name)!
    expect(detail.request).toBe(label)
    expect(detail.part).toEqual({ kind: "lesson", id: first })
    expect(detail.stages.map((s) => s.stage)).toEqual([
      "write",
      "check",
      "publish",
    ])
    expect(detail.progress).toBe(1000)
    expect(partProgress(500)).toBe(0)

    const notice = claimNotices(h.db, "s", h.clock.t, 0, name).find(
      (n) => n.buildId === id
    )!
    expect([notice.request, notice.message]).toEqual([
      label,
      `${label} is ready`,
    ])
  }, 60_000)
})

describe("Try again (FR-006, SC-003, D47)", () => {
  /** The outline, Lesson 1's files, the built list, progress and reviews. */
  function snapshot(courseId: string, lessonId: string) {
    const read = (...p: string[]) => readFileSync(live(courseId, ...p), "utf8")
    return {
      outline: read("course.yaml"),
      lesson: [
        read("lessons", `${lessonId}.yaml`),
        read("lessons", `${lessonId}.md`),
      ],
      built: read("built.json"),
      progress: h.db.select().from(lessonProgress).all(),
      reviews: h.db.select().from(conceptSchedule).all(),
    }
  }

  it("Lesson 2 failing its Write gate three times changes nothing else; trying again rebuilds only it", async () => {
    const { requestId, courseId } = await outlinePublished()
    const [first, second] = course(courseId).course.modules[0].lessons
    // The learner did Lesson 1, and a review of it is due.
    started(courseId, first)
    h.db
      .insert(conceptSchedule)
      .values({
        courseId,
        conceptId:
          course(courseId).lessonsById.get(first)!.lesson.concepts[0].id,
        lessonDay: "2026-12-01",
        dueDay: "2026-12-02",
        lastEventDay: "2026-12-01",
        intervalDays: 1,
        ease: 2.5,
        laterDayReviews: 0,
        lastGrade: null,
        versionCursor: 0,
      })
      .run()
    const before = snapshot(courseId, first)

    h.adopt(requestId, FIXTURE, { brokenPart: true })
    expect(buildPart(actions(), courseId, "lesson", second).ok).toBe(true)
    await h.drain()
    const failed = partBuild("lesson", second)!
    expect([failed.state, failed.stage]).toEqual(["not_built", "write"])
    expect(
      h.db
        .select()
        .from(buildStage)
        .where(eq(buildStage.buildId, failed.id))
        .all()
        .find((s) => s.stage === "write")!.attempts
    ).toBe(3)
    expect(snapshot(courseId, first)).toEqual(before)

    // Try again, after the learner confirmed: only Lesson 2, from Write.
    h.adopt(requestId, FIXTURE)
    const spent = h.calls.length
    const again = tryAgain(actions(), courseId, "lesson", second)
    if (!again.ok) throw new Error(again.reason)
    expect(again.buildId).not.toBe(failed.id)
    const retry = loadBuild(h.db, again.buildId)
    expect([retry.state, retry.stage, retry.stages.write.attempts]).toEqual([
      "queued",
      "write",
      0,
    ])
    await h.drain()
    expect(status(courseId, "lesson", second)).toBe("built")
    expect(h.calls.slice(spent).every((c) => c.buildId === again.buildId)).toBe(
      true
    )
    const after = snapshot(courseId, first)
    expect([
      after.outline,
      after.lesson,
      after.progress,
      after.reviews,
    ]).toEqual([before.outline, before.lesson, before.progress, before.reviews])
    expect(listed(courseId)).toEqual([`lesson:${first}`, `lesson:${second}`])
  }, 90_000)

  it("queues nothing for a part that is not Not built, or when ChatGPT cannot build", async () => {
    const { courseId } = await outlinePublished()
    const [first, second] = course(courseId).course.modules[0].lessons
    const n = builds().length
    expect(tryAgain(actions(), courseId, "lesson", first)).toEqual({
      ok: false,
      reason: "not_failed",
    })
    expect(tryAgain(actions(), courseId, "lesson", second)).toEqual({
      ok: false,
      reason: "not_failed",
    })
    await failLesson(courseId, second)
    const limited: ActionDeps = {
      ...actions(),
      connection: {
        status: () => ({
          state: "connected",
          active: { id: "r1", usageLimited: true },
        }),
        clearUsageLimit: () => {},
      },
    }
    expect(tryAgain(limited, courseId, "lesson", second)).toEqual({
      ok: false,
      reason: "connection",
    })
    expect(builds()).toHaveLength(n + 1)
    // Once it is queued again, a second Try again finds nothing to retry.
    expect(tryAgain(actions(), courseId, "lesson", second).ok).toBe(true)
    expect(tryAgain(actions(), courseId, "lesson", second)).toEqual({
      ok: false,
      reason: "not_failed",
    })
  }, 60_000)
})
