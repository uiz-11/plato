// Corrections in the build (v1.5 T002; decisions D11–D20): a later lesson's
// review finds a factual error in a built lesson, Check keeps the backed ones
// and publishing appends them to `corrections.yaml`. Driven through the
// runner with the fixture model, as a learner's builds run.

import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { and, asc, eq } from "drizzle-orm"
import { afterEach, describe, expect, it } from "vitest"
import { parse } from "yaml"

import { loadBuild } from "@/lib/builder/store"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { build } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"
import type { Knobs } from "@/scripts/lib/builder-fixture"

import { queuePartByHand } from "./follow"
import { readBuiltManifest } from "./publication"

const FIXTURE = "how-encryption-works"

let h: Harness
afterEach(() => h.close())

const live = (courseId: string, ...path: string[]) =>
  join(h.roots.built, "courses", courseId, ...path)

const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex")

function course(courseId: string): LoadedCourse {
  const entry = readBuiltManifest(h.roots.built).find((e) => e.id === courseId)
  return loadCourseDir(
    join(h.roots.built, "courses", courseId),
    entry!,
    h.roots.built,
    "built"
  )
}

/** The outline, published, and Lesson 1 built, with corrections written. */
async function started(): Promise<{
  requestId: string
  courseId: string
  lessons: string[]
}> {
  h = createHarness({ corrections: true })
  const r = h.submit(FIXTURE)
  h.db
    .update(build)
    .set({ targetKind: "outline" })
    .where(eq(build.id, r.buildId))
    .run()
  await h.drain()
  const courseId = loadBuild(h.db, r.buildId).courseId!
  const lessons = course(courseId).course.modules.flatMap((m) => m.lessons)
  return { requestId: r.requestId, courseId, lessons }
}

/** Builds `lesson` with the fixture model playing `knobs`. */
async function buildLesson(
  s: { requestId: string; courseId: string },
  lesson: string,
  knobs: Knobs = {}
) {
  h.adopt(s.requestId, FIXTURE, knobs)
  const id = queuePartByHand(
    h.db,
    course(s.courseId),
    "lesson",
    lesson,
    "r1",
    h.clock.t
  )
  expect(id).not.toBeNull()
  await h.drain()
  const b = h.db.select().from(build).where(eq(build.id, id!)).get()!
  return { buildId: id!, state: b.state }
}

const corrections = (courseId: string) =>
  existsSync(live(courseId, "corrections.yaml"))
    ? (
        parse(readFileSync(live(courseId, "corrections.yaml"), "utf8"), {
          schema: "failsafe",
        }) as { corrections: Record<string, unknown>[] }
      ).corrections
    : []

/** A sentence of a lesson's brief, as an error would quote it. */
function sentence(courseId: string, lesson: string, n = 0): string {
  const md = readFileSync(live(courseId, "lessons", `${lesson}.md`), "utf8")
  const found = md
    .split("\n")
    .filter((l) => l.length > 50 && !l.startsWith("#") && !l.startsWith(":"))
    .map((l) => l.replace(/ :cite\[[^\]]*\]\s*$/, "").trim())
    .filter((l) => md.split(l).length === 2)
  return found[n]
}

function audit(courseId: string, lesson: string) {
  const dir = live(courseId, "_audit", `lesson-${lesson}`)
  const file = readdirSync(dir).find((f) => /^errors-.+\.yaml$/.test(f))!
  return (
    parse(readFileSync(join(dir, file), "utf8"), { schema: "failsafe" }) as {
      errors: { passage: string; reason?: string }[]
    }
  ).errors
}

describe("corrections in the build (D11–D19)", () => {
  it("keeps one backed error, publishes it once, and leaves Lesson 1 as it was", async () => {
    const s = await started()
    // The second module's two lessons: the second one's review reports on the first.
    const [, l2b, l1, l3] = s.lessons
    await buildLesson(s, l2b)
    await buildLesson(s, l1)
    const before = [
      sha(live(s.courseId, "lessons", `${l1}.md`)),
      sha(live(s.courseId, "lessons", `${l1}.yaml`)),
      JSON.stringify(
        JSON.parse(
          readFileSync(live(s.courseId, "built.json"), "utf8")
        ).built.find((t: { id: string }) => t.id === l1)
      ),
    ]
    const backed = sentence(s.courseId, l1, 0)
    const built = await buildLesson(s, l3, {
      reviewOpenOnce: l3,
      rewordOnFix: l3,
      lessonErrors: [
        { lesson: l1, passage: backed, issue: "It is wrong." },
        {
          lesson: l1,
          passage: sentence(s.courseId, l1, 1),
          issue: "Wrong too.",
        },
        {
          lesson: l1,
          passage: "A sentence the lesson does not have.",
          issue: "x",
        },
        {
          lesson: l1,
          passage: backed,
          issue: "Reported again in the next attempt.",
        },
      ],
      correctionChecks: ["confirmed", "unsupported"],
    })
    expect(built.state).toBe("done")
    const kept = corrections(s.courseId)
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({
      lesson: l1,
      passage: backed,
      by: `lesson-${l3}`,
    })
    expect(typeof kept[0].at).toBe("string")
    // Lesson 1's files and its entry are unchanged.
    expect([
      sha(live(s.courseId, "lessons", `${l1}.md`)),
      sha(live(s.courseId, "lessons", `${l1}.yaml`)),
      JSON.stringify(
        JSON.parse(
          readFileSync(live(s.courseId, "built.json"), "utf8")
        ).built.find((t: { id: string }) => t.id === l1)
      ),
    ]).toEqual(before)
    // The others are in the audit with the reason each failed; the kept one has none.
    const reasons = Object.fromEntries(
      audit(s.courseId, l3).map((e) => [e.passage, e.reason])
    )
    expect(reasons[backed]).toBeUndefined()
    expect(reasons[sentence(s.courseId, l1, 1)]).toBe("claim not supported")
    expect(reasons["A sentence the lesson does not have."]).toBe(
      "passage not found"
    )
    // Asked twice (two Check attempts), checked once; the second candidate once.
    const checks = h.calls.filter(
      (c) =>
        c.buildId === built.buildId && c.task.startsWith("check correction ")
    )
    expect(checks).toHaveLength(2)
  }, 120_000)

  it("writes nothing and asks for nothing while corrections are off", async () => {
    const s = await started()
    h.close()
    h = createHarness() // off, as on main until T004
    const r = h.submit(FIXTURE)
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, r.buildId))
      .run()
    await h.drain()
    const courseId = loadBuild(h.db, r.buildId).courseId!
    const lessons = course(courseId).course.modules.flatMap((m) => m.lessons)
    const l1 = lessons[0]
    const l2 = lessons[1]
    h.adopt(r.requestId, FIXTURE, {
      lessonErrors: [
        { lesson: l1, passage: sentence(courseId, l1), issue: "Wrong." },
      ],
    })
    const id = queuePartByHand(
      h.db,
      course(courseId),
      "lesson",
      l2,
      "r1",
      h.clock.t
    )!
    await h.drain()
    expect(loadBuild(h.db, id).state).toBe("done")
    expect(existsSync(live(courseId, "corrections.yaml"))).toBe(false)
    expect(h.calls.some((c) => c.task.startsWith("check correction "))).toBe(
      false
    )
    void s
  }, 120_000)
})
