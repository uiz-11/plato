// The partial-course journey of the release checks (v1.2 T012, D50): outline,
// Lesson 1, Lesson 2 failing then retried, a checkpoint, then backup and
// restore, after which the restored course builds its next lesson. Only the
// model is scripted. The runner, publication, `db:backup`, `stageRestore` and
// `applyPendingRestore` are real, and the restored folder is opened afresh, as
// a restarted process does, with the first harness gone.

import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { asc, eq } from "drizzle-orm"
import { afterEach, describe, expect, it } from "vitest"

import { loadBuild } from "@/lib/builder/store"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { applyPendingRestore, backup, stageRestore } from "@/lib/db/files"
import { migrationsFolder } from "@/lib/db/migrate"
import { build } from "@/lib/db/schema"
import { partStatus } from "@/lib/engine/status"
import { createHarness, type Harness } from "@/test/runner"

import { readBuiltManifest } from "./publication"
import { buildPart, tryAgain, type ActionDeps } from "./requests"

const FIXTURE = "how-encryption-works"

let h: Harness
const scratch: string[] = []
afterEach(() => {
  h?.close()
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true })
})

const builds = () => h.db.select().from(build).orderBy(asc(build.seq)).all()

function course(courseId: string): LoadedCourse {
  const entry = readBuiltManifest(h.roots.built).find((e) => e.id === courseId)
  return loadCourseDir(
    join(h.roots.built, "courses", courseId),
    entry!,
    h.roots.built,
    "built"
  )
}

const status = (courseId: string, kind: "lesson" | "checkpoint", id: string) =>
  partStatus(course(courseId), kind, id, builds()).status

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
    catalog: () => ({ published: [], notBuilt: [] }),
    now: () => h.clock.t,
    course: (id) => course(id),
  }
}

/** The part builds of `id`, oldest first, as `state`s. */
const statesOf = (kind: "lesson" | "checkpoint", id: string) =>
  builds()
    .filter((b) => b.targetKind === kind && b.targetId === id)
    .map((b) => b.state)

describe("a partial course, from its request to a restore", () => {
  it("builds, fails and retries a lesson, builds a checkpoint, and after a backup and restore builds its next lesson from the restored store", async () => {
    // Outline, then Lesson 1 by itself (D39).
    h = createHarness()
    const r = h.submit(FIXTURE)
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, r.buildId))
      .run()
    await h.drain()
    const { courseId } = loadBuild(h.db, r.buildId)
    expect(courseId).toBeTruthy()
    const [m1, m2] = course(courseId!).course.modules
    const [l1, l2] = m1.lessons
    const next = m2.lessons[0]
    expect(status(courseId!, "lesson", l1)).toBe("built")
    expect(status(courseId!, "lesson", l2)).toBe("planned")

    // Lesson 2 cannot be written, so it ends Not built; Try again builds it.
    h.adopt(r.requestId, FIXTURE, { brokenPart: true })
    expect(buildPart(actions(), courseId!, "lesson", l2).ok).toBe(true)
    await h.drain()
    expect(status(courseId!, "lesson", l2)).toBe("not_built")
    h.adopt(r.requestId, FIXTURE)
    const again = tryAgain(actions(), courseId!, "lesson", l2)
    expect(again.ok).toBe(true)
    await h.drain()
    expect(status(courseId!, "lesson", l2)).toBe("built")
    expect(statesOf("lesson", l2)).toEqual(["not_built", "done"])

    // Its module's lessons are built, so its checkpoint builds.
    expect(buildPart(actions(), courseId!, "checkpoint", m1.id).ok).toBe(true)
    await h.drain()
    expect(status(courseId!, "checkpoint", m1.id)).toBe("built")
    expect(status(courseId!, "lesson", next)).toBe("planned")

    // Back up, and let that process go.
    const root = mkdtempSync(join(tmpdir(), "plato-journey-"))
    scratch.push(root)
    const dest = join(root, "backup")
    backup(h.dbPath, h.roots.built, dest)
    h.close()

    // Restore into another data folder, as `db:restore` and a start do.
    const data = join(root, "restored")
    const dbPath = join(data, "plato.db")
    const builtDir = join(data, "built")
    stageRestore(dest, dbPath, migrationsFolder, new Date(), builtDir)
    expect(
      applyPendingRestore(dbPath, { migrationsFolder, builtDir })
    ).toMatchObject({ status: "restored", courses: 1 })
    expect(readdirSync(data).sort()).toEqual(
      expect.arrayContaining(["built", "course-sources", "plato.db"])
    )
    const store = join(data, "course-sources", courseId!)
    expect(existsSync(join(store, "stages", "sources.json"))).toBe(true)

    // A fresh process on the restored folder: nothing of the first remains.
    h = createHarness({}, undefined, data)
    h.adopt(r.requestId, FIXTURE)
    expect(h.sources).toBe(join(data, "course-sources"))
    expect(h.roots.built).toBe(builtDir)
    expect(status(courseId!, "lesson", l1)).toBe("built")
    expect(status(courseId!, "lesson", l2)).toBe("built")
    expect(status(courseId!, "checkpoint", m1.id)).toBe("built")
    expect(statesOf("lesson", l2)).toEqual(["not_built", "done"])
    expect(status(courseId!, "lesson", next)).toBe("planned")

    // The next lesson builds from the restored store and publishes there.
    expect(existsSync(join(store, "passages", `${next}.json`))).toBe(false)
    expect(buildPart(actions(), courseId!, "lesson", next).ok).toBe(true)
    await h.drain()
    expect(status(courseId!, "lesson", next)).toBe("built")
    expect(existsSync(join(store, "passages", `${next}.json`))).toBe(true)
    expect(
      builds()
        .filter((b) => b.targetId === next)
        .map((b) => b.state)
    ).toEqual(["done"])
  }, 120_000)
})
