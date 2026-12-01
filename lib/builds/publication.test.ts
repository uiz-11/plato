import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { asc, eq } from "drizzle-orm"
import { afterEach, describe, expect, it } from "vitest"

import { BuildNotRunning, loadBuild } from "@/lib/builder/store"
import type { Publisher } from "@/lib/builder/stages"
import { loadCourseDir } from "@/lib/content/load"
import { buildNotice, buildStep } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"

import {
  appPublisher,
  readBuiltManifest,
  type PublisherDeps,
} from "./publication"
import { enqueueBuild } from "./queue"

// Recoverable in-app publication (tasks T007; spec FR-010, FR-020; plan:
// In-app publication).

let h: Harness
afterEach(() => h.close())

/** A runner whose publisher runs `around` in place of the real one. */
function withPublisher(
  around: (real: Publisher, deps: PublisherDeps) => Publisher
): Harness {
  h = createHarness({
    publisher: (deps) => around(appPublisher(deps), deps),
  })
  return h
}

const builtCourses = () =>
  existsSync(join(h.roots.built, "courses"))
    ? readdirSync(join(h.roots.built, "courses"))
    : []

describe("in-app publication", () => {
  it("finishes a build whose course committed just before a restart", async () => {
    withPublisher((real) => async (c) => {
      await real(c)
      // The process dies after the manifest commit, before Done.
      void h.runner.stop()
      throw new Error("killed")
    })
    const a = h.submit("leap-years")
    await h.drain()
    const entry = readBuiltManifest(h.roots.built)[0]
    expect(entry.requestId).toBe(a.requestId)
    expect(loadBuild(h.db, a.buildId)).toMatchObject({
      state: "building",
      stage: "publish",
    })

    const runner = h.restart()
    expect(runner.recover().completed).toEqual([a.buildId])
    expect(loadBuild(h.db, a.buildId)).toMatchObject({
      state: "done",
      courseId: entry.id,
      progress: 1000,
    })
    // One entry, one course folder, one Done notice.
    expect(readBuiltManifest(h.roots.built)).toHaveLength(1)
    expect(builtCourses()).toEqual([entry.id])
    expect(
      h.db
        .select({ kind: buildNotice.kind })
        .from(buildNotice)
        .where(eq(buildNotice.buildId, a.buildId))
        .all()
    ).toEqual([{ kind: "done" }])
  }, 60_000)

  it("repeats an interrupted publication without a duplicate entry", async () => {
    let first = true
    withPublisher((real) => async (c) => {
      const out = await real(c)
      if (first) {
        first = false
        // A dropped step after the commit: the step repeats in place.
        throw Object.assign(new Error("dropped"), { name: "AbortError" })
      }
      return out
    })
    const a = h.submit("leap-years")
    await h.drain()
    expect(loadBuild(h.db, a.buildId).state).toBe("done")
    expect(readBuiltManifest(h.roots.built)).toHaveLength(1)
  }, 60_000)

  it("replaces a partial copy left by an earlier attempt", async () => {
    withPublisher((real) => async (c) => {
      // An earlier attempt left an incomplete folder at the course's place.
      const dir = join(h.roots.built, "courses", c.courseId)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, "course.yaml"), "id: partial\n")
      mkdirSync(join(h.roots.built, ".staging", "x"), { recursive: true })
      return real(c)
    })
    const a = h.submit("leap-years")
    await h.drain()
    const { courseId } = loadBuild(h.db, a.buildId)
    const course = loadCourseDir(
      join(h.roots.built, "courses", courseId!),
      null,
      h.roots.built,
      "built"
    )
    expect(course.lessons.length).toBeGreaterThan(0)
    // Staging copies never stay.
    h.restart().recover()
    expect(existsSync(join(h.roots.built, ".staging"))).toBe(false)
  }, 60_000)

  it("discards what an uncommitted publication left, and nothing visible", async () => {
    h = createHarness()
    mkdirSync(join(h.roots.built, "courses", "tides-7f3k"), { recursive: true })
    mkdirSync(join(h.roots.built, ".staging", "abc", "courses"), {
      recursive: true,
    })
    expect(h.runner.recover().discarded).toEqual(["tides-7f3k"])
    expect(builtCourses()).toEqual([])
    expect(existsSync(join(h.roots.built, ".staging"))).toBe(false)
  })
})

describe("recovery at start-up", () => {
  it("leaves alone an active build of a published request that is not at Publish", () => {
    h = createHarness()
    const a = h.submit("leap-years")
    mkdirSync(h.roots.built, { recursive: true })
    writeFileSync(
      join(h.roots.built, "published.json"),
      JSON.stringify({
        courses: [
          {
            id: "leap-years-1abc",
            requestId: a.requestId,
            publishedAt: "2026-12-01T00:00:00Z",
          },
        ],
      })
    )
    expect(h.runner.recover().completed).toEqual([])
    expect(loadBuild(h.db, a.buildId).state).toBe("queued")
  })
})

describe("a request with an earlier built entry", () => {
  function staleEntry(requestId: string) {
    mkdirSync(h.roots.built, { recursive: true })
    writeFileSync(
      join(h.roots.built, "published.json"),
      JSON.stringify({
        courses: [
          {
            id: "leap-years-9zzz",
            requestId,
            publishedAt: "2026-11-01T00:00:00Z",
          },
        ],
      })
    )
  }

  it("a start-over can be cancelled, and publishes its own course", async () => {
    h = createHarness()
    const a = h.submit("leap-years")
    // An earlier course for the request left the catalog (Not built).
    staleEntry(a.requestId)
    expect(await h.runner.cancel(a.buildId)).toEqual({ cancelled: true })
    const again = enqueueBuild(
      h.db,
      { requestId: a.requestId, registrationId: "r1" },
      h.clock.t
    )
    await h.drain()
    const snap = loadBuild(h.db, again)
    expect(snap.state).toBe("done")
    expect(snap.courseId).not.toBe("leap-years-9zzz")
    expect(readBuiltManifest(h.roots.built).map((e) => e.id)).toEqual([
      "leap-years-9zzz",
      snap.courseId,
    ])
  }, 60_000)
})

describe("an unreadable built manifest", () => {
  it("does not stop recovery or cancelling", async () => {
    h = createHarness()
    const a = h.submit("leap-years")
    mkdirSync(h.roots.built, { recursive: true })
    writeFileSync(join(h.roots.built, "published.json"), '{ "courses": [')
    expect(h.runner.recover()).toEqual({ completed: [], discarded: [] })
    expect(await h.runner.cancel(a.buildId)).toEqual({ cancelled: true })
  })
})

describe("a course id taken before Publish", () => {
  it("ends the build Not built instead of pausing it for good", async () => {
    withPublisher((real, deps) => async (c) => {
      // Another catalog root took the id after Scope chose it.
      mkdirSync(join(deps.roots.built, "courses", c.courseId), {
        recursive: true,
      })
      writeFileSync(
        join(deps.roots.built, "published.json"),
        JSON.stringify({
          courses: [{ id: c.courseId, publishedAt: "2026-12-01T00:00:00Z" }],
        })
      )
      return real(c)
    })
    const a = h.submit("leap-years")
    await h.drain()
    expect(loadBuild(h.db, a.buildId)).toMatchObject({
      state: "not_built",
      notBuiltReason: "Another course already uses this course's id",
    })
    expect(
      readBuiltManifest(h.roots.built).filter(
        (e) => e.requestId === a.requestId
      )
    ).toEqual([])
  }, 60_000)
})

describe("cancellation and publication (FR-010)", () => {
  it("a cancel that arrives after the commit is refused, and the build is Done", async () => {
    let cancel: Promise<unknown> | null = null
    withPublisher((real, deps) => async (c) => {
      const out = real(c)
      cancel = h.runner.cancel(deps.buildId)
      return out
    })
    const a = h.submit("leap-years")
    await h.drain()
    expect(await cancel).toEqual({ cancelled: false, reason: "published" })
    expect(loadBuild(h.db, a.buildId).state).toBe("done")
    expect(readBuiltManifest(h.roots.built)).toHaveLength(1)
  }, 60_000)

  it("a cancel that arrives first wins: the course never becomes visible", async () => {
    let cancel: Promise<unknown> | null = null
    let refused: unknown = null
    withPublisher((real, deps) => async (c) => {
      cancel = h.runner.cancel(deps.buildId)
      try {
        return await real(c)
      } catch (e) {
        refused = e
        throw e
      }
    })
    const a = h.submit("leap-years")
    await h.drain()
    expect(await cancel).toEqual({ cancelled: true })
    expect(refused).toBeInstanceOf(BuildNotRunning)
    expect(loadBuild(h.db, a.buildId).state).toBe("cancelled")
    expect(readBuiltManifest(h.roots.built)).toEqual([])
    expect(builtCourses()).toEqual([])
    // The publish step never committed.
    const publish = h.db
      .select()
      .from(buildStep)
      .where(eq(buildStep.buildId, a.buildId))
      .orderBy(asc(buildStep.seq))
      .all()
      .filter((s) => s.name === "publish the course")
    expect(publish.every((s) => s.status === "running")).toBe(true)
  }, 60_000)
})
