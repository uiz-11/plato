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
import { build, buildStage } from "@/lib/db/schema"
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

  /** `n` passages of `lesson`'s brief, each occurring once: 40 characters from spaced places. */
  function passages(courseId: string, lesson: string, n: number): string[] {
    const md = readFileSync(live(courseId, "lessons", `${lesson}.md`), "utf8")
    const out: string[] = []
    for (let i = 20; out.length < n && i + 40 < md.length; i += 90) {
      const p = md.slice(i, i + 40).trim()
      if (p.length > 30 && !p.includes("\n") && md.split(p).length === 2)
        out.push(p)
    }
    expect(out.length).toBe(n)
    return out
  }

  /** A part build of the second module's second lesson with `n` errors in the first, and these checks. */
  async function withErrors(
    n: number,
    checks: Knobs["correctionChecks"],
    extra: Knobs = {}
  ) {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const ps = passages(s.courseId, c, n)
    const built = await buildLesson(s, d, {
      lessonErrors: ps.map((passage, i) => ({
        lesson: c,
        passage,
        issue: `Wrong ${i + 1}.`,
      })),
      correctionChecks: checks,
      ...extra,
    })
    const asked = h.calls.filter(
      (x) =>
        x.buildId === built.buildId && x.task.startsWith("check correction ")
    ).length
    return { s, c, d, ps, built, asked }
  }

  it("publishes 3 of 5 backed errors and makes 3 checks (the caps)", async () => {
    const r = await withErrors(5, [])
    expect(r.built.state).toBe("done")
    expect(r.asked).toBe(3)
    expect(corrections(r.s.courseId).map((x) => x.passage)).toEqual(
      r.ps.slice(0, 3)
    )
  }, 120_000)

  it("makes 6 checks of 8 errors that all fail, and publishes none", async () => {
    const r = await withErrors(8, Array(8).fill("unsupported"))
    expect(r.built.state).toBe("done")
    expect(r.asked).toBe(6)
    expect(corrections(r.s.courseId)).toEqual([])
    const reasons = audit(r.s.courseId, r.d).map((e) => e.reason)
    expect(reasons.filter((x) => x === "claim not supported")).toHaveLength(6)
    expect(reasons.filter((x) => x?.startsWith("not checked"))).toHaveLength(2)
  }, 120_000)

  it("stops at the third that passes: fail, pass, fail, pass, pass makes 5 checks and never the 6th or 7th", async () => {
    const r = await withErrors(7, [
      "unsupported",
      "confirmed",
      "unsupported",
      "confirmed",
      "confirmed",
    ])
    expect(r.asked).toBe(5)
    expect(corrections(r.s.courseId).map((x) => x.passage)).toEqual([
      r.ps[1],
      r.ps[3],
      r.ps[4],
    ])
  }, 120_000)

  it("takes the errors in the order found across Check attempts", async () => {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const ps = passages(s.courseId, c, 5)
    const built = await buildLesson(s, d, {
      reviewOpenOnce: d,
      rewordOnFix: d,
      lessonErrors: ps
        .slice(0, 2)
        .map((passage) => ({ lesson: c, passage, issue: "Wrong." })),
      // The second attempt's review also finds three more.
      answer: (task, value, call) =>
        task === "review the course" && call === 2
          ? {
              ...value,
              errors: [
                ...ps
                  .slice(2)
                  .map((passage) => ({ ...value.errors[0], passage })),
                ...value.errors,
              ],
            }
          : value,
    })
    expect(built.state).toBe("done")
    // The first attempt's errors come first, whatever order the second reported them in.
    expect(corrections(s.courseId).map((x) => x.passage)).toEqual(
      ps.slice(0, 3)
    )
  }, 120_000)

  it("lets a failed, unparsable or erroring claim check leave the lesson publishing and the error in the audit", async () => {
    const r = await withErrors(3, ["error", "garbage", "confirmed"])
    expect(r.built.state).toBe("done")
    expect(corrections(r.s.courseId).map((x) => x.passage)).toEqual([r.ps[2]])
    const reasons = audit(r.s.courseId, r.d).map((e) => e.reason)
    expect(reasons).toEqual(["check failed", "check failed", undefined])
    // No Check attempt was added by any of it.
    const check = h.db
      .select()
      .from(buildStage)
      .where(
        and(
          eq(buildStage.buildId, r.built.buildId),
          eq(buildStage.stage, "check")
        )
      )
      .get()!
    expect(check.attempts).toBe(1)
  }, 120_000)
})
