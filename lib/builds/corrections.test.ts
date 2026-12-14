// Corrections in the build (v1.5 T002; decisions D11–D20): a later lesson's
// review finds a factual error in a built lesson, Check keeps the backed ones
// and publishing appends them to `corrections.yaml`. Driven through the
// runner with the fixture model, as a learner's builds run.

import { createHash } from "node:crypto"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, eq } from "drizzle-orm"
import { afterEach, describe, expect, it } from "vitest"
import { parse } from "yaml"

import * as P from "@/lib/builder/prompts"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import { applyEvent, loadBuild } from "@/lib/builder/store"
import { readCorrections } from "@/lib/content/corrections"
import { deleteCourse } from "@/lib/courses/delete"
import { BACKUP_BUILT, backup } from "@/lib/db/files"
import { validateCourse } from "@/lib/content/validate"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import { build, buildStage, buildStep } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"
import type { Knobs } from "@/scripts/lib/builder-fixture"

import { queuePartByHand } from "./follow"
import {
  appendCorrections,
  appPublisher,
  readBuiltManifest,
} from "./publication"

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
    // The second moduleId's two lessons: the second one's review reports on the first.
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
    h = createHarness({ corrections: false }) // the switch off (D38)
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

  /** A part build of the second moduleId's second lesson with `n` errors in the first, and these checks. */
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

  it("does not check an error whose passage is not in the lesson's brief exactly once, whose source is not kept, or that was only in the .yaml", async () => {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const md = readFileSync(live(s.courseId, "lessons", `${c}.md`), "utf8")
    const yaml = readFileSync(live(s.courseId, "lessons", `${c}.yaml`), "utf8")
    const twice = "the "
    expect(md.split(twice).length - 1).toBeGreaterThan(1)
    const onlyYaml = yaml
      .split("\n")
      .map((l) => l.replace(/^[\s-]*[a-zA-Z]+:\s*/, "").trim())
      .find((l) => l.length > 25 && !md.includes(l))!
    expect(onlyYaml).toBeTruthy()
    const good = passages(s.courseId, c, 1)[0]
    const built = await buildLesson(s, d, {
      lessonErrors: [
        { lesson: c, passage: twice, issue: "x" },
        { lesson: c, passage: onlyYaml, issue: "x" },
        { lesson: c, passage: good, issue: "x", source: "src-no-such-source" },
      ],
    })
    expect(built.state).toBe("done")
    expect(corrections(s.courseId)).toEqual([])
    const reasons = audit(s.courseId, d).map((e) => e.reason)
    expect(reasons[0]).toMatch(/^passage found \d+ times$/)
    expect(reasons.slice(1)).toEqual(["passage not found", "unknown source"])
    expect(
      h.calls.some(
        (x) =>
          x.buildId === built.buildId && x.task.startsWith("check correction ")
      )
    ).toBe(false)
  }, 120_000)

  it("keeps nothing when the check answers no claim, or confirms one claim and not the other", async () => {
    const r = await withErrors(2, ["empty", "mixed"])
    expect(r.built.state).toBe("done")
    expect(corrections(r.s.courseId)).toEqual([])
    expect(audit(r.s.courseId, r.d).map((e) => e.reason)).toEqual([
      "claim not supported",
      "claim not supported",
    ])
  }, 120_000)

  it("refuses a publication whose corrections name a source, a lesson or an exercise the course does not have, and leaves the course as it was", async () => {
    for (const bad of [
      { source: "src-no-such-source" },
      { lesson: "no-such-lesson" },
      { exercises: ["e-no-such-exercise"] },
    ]) {
      // What Check would have kept, with one wrong field, once Lesson 1 is built.
      let kept: Record<string, unknown> | null = null
      h = createHarness({
        corrections: true,
        publisher: (deps) => {
          const real = appPublisher(deps)
          return async (x) => {
            if (kept && x.target)
              writeFileSync(
                join(x.root, "corrections.json"),
                JSON.stringify({ corrections: [{ ...kept, ...bad }] })
              )
            return real(x)
          }
        },
      })
      const r = h.submit(FIXTURE)
      h.db
        .update(build)
        .set({ targetKind: "outline" })
        .where(eq(build.id, r.buildId))
        .run()
      await h.drain()
      const courseId = loadBuild(h.db, r.buildId).courseId!
      const lessons = course(courseId).course.modules.flatMap((m) => m.lessons)
      kept = {
        lesson: lessons[0],
        passage: "A passage.",
        right: "What is right.",
        source: course(courseId).course.sources[0].id,
        exercises: [],
      }
      const built = await buildLesson(
        { requestId: r.requestId, courseId },
        lessons[1]
      )
      expect(built.state, JSON.stringify(bad)).toBe("not_built")
      expect(corrections(courseId)).toEqual([])
      expect(existsSync(live(courseId, "lessons", `${lessons[1]}.md`))).toBe(
        false
      )
      h.close()
    }
  }, 240_000)

  it("pauses on a usage limit during a claim check, and checks again after Continue", async () => {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const passage = passages(s.courseId, c, 1)[0]
    let armed = true
    h.hook.fn = (_n, task) => {
      if (armed && task.startsWith("check correction ")) {
        armed = false
        throw new ProviderError("usage_limit", emptyDiagnostics())
      }
    }
    const built = await buildLesson(s, d, {
      lessonErrors: [{ lesson: c, passage, issue: "Wrong." }],
    })
    // The limit paused the build as anywhere else; nothing was committed for the check.
    expect(built.state).toBe("paused")
    expect(loadBuild(h.db, built.buildId).pauseReason).toBe("usage_limit")
    expect(corrections(s.courseId)).toEqual([])
    applyEvent(h.db, built.buildId, { type: "continue" }, h.clock.t)
    await h.drain()
    expect(loadBuild(h.db, built.buildId).state).toBe("done")
    expect(corrections(s.courseId).map((x) => x.passage)).toEqual([passage])
  }, 120_000)

  it("does not keep a correction whose confirming quote the source does not hold", async () => {
    const r = await withErrors(2, ["quote-missing", "confirmed"])
    expect(corrections(r.s.courseId).map((x) => x.passage)).toEqual([r.ps[1]])
    expect(audit(r.s.courseId, r.d).map((e) => e.reason)).toEqual([
      "claim not supported",
      undefined,
    ])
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

  /** The second moduleId, `c` and `d` built: `c` has a correction found by `d`. */
  async function corrected(extra: Knobs = {}) {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const ps = passages(s.courseId, c, 3)
    const built = await buildLesson(s, d, {
      lessonErrors: [
        {
          lesson: c,
          passage: ps[0],
          issue: "Wrong.",
          right: "The right claim, spelled out.",
        },
      ],
      ...extra,
    })
    expect(built.state).toBe("done")
    return { s, c, d, ps }
  }

  it("asks for corrections with the kept sources named, and keeps only the exercises the lesson has", async () => {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const ps = passages(s.courseId, c, 2)
    const real = (
      parse(readFileSync(live(s.courseId, "lessons", `${c}.yaml`), "utf8")) as {
        exercises: { id: string }[]
      }
    ).exercises[0].id
    const built = await buildLesson(s, d, {
      lessonErrors: [
        {
          lesson: c,
          passage: ps[0],
          issue: "Wrong.",
          exercises: [real, "e-no-such-exercise"],
        },
        { lesson: c, passage: ps[1], issue: "Wrong.", exercises: [] },
      ],
    })
    expect(built.state).toBe("done")
    const kept = corrections(s.courseId)
    expect(kept.map((x) => x.exercises)).toEqual([[real], []])
    const review = h.calls.find(
      (x) => x.buildId === built.buildId && x.task === "review the course"
    )!
    expect(review.instructions).toBe(P.REVIEW_PART_CORRECTIONS)
    for (const src of course(s.courseId).course.sources)
      expect(review.input).toContain(`${src.id}: ${src.title}`)
  }, 120_000)

  it("asks for nothing more and lists no sources while corrections are off", async () => {
    h = createHarness({ corrections: false })
    const r = h.submit(FIXTURE)
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, r.buildId))
      .run()
    await h.drain()
    const courseId = loadBuild(h.db, r.buildId).courseId!
    const [, b, c, d] = course(courseId).course.modules.flatMap(
      (m) => m.lessons
    )
    const s = { requestId: r.requestId, courseId }
    await buildLesson(s, b)
    await buildLesson(s, c)
    const built = await buildLesson(s, d, {
      lessonErrors: [
        { lesson: c, passage: passages(courseId, c, 1)[0], issue: "Wrong." },
      ],
    })
    const review = h.calls.find(
      (x) => x.buildId === built.buildId && x.task === "review the course"
    )!
    expect(review.instructions).toBe(P.REVIEW_PART)
    expect(review.input).not.toContain("Kept sources")
    expect(h.calls.some((x) => x.task.startsWith("check correction "))).toBe(
      false
    )
    expect(existsSync(live(courseId, "corrections.yaml"))).toBe(false)
    // The error is still recorded, as in v1.4: no reason, no correction step.
    expect(audit(courseId, d)).toHaveLength(1)
    expect(audit(courseId, d)[0].reason).toBeUndefined()
    const steps = h.db
      .select()
      .from(buildStep)
      .where(eq(buildStep.buildId, built.buildId))
      .all()
    expect(steps.some((x) => /corrections/.test(x.name))).toBe(false)
  }, 120_000)

  it("publishes nothing new for a passage already corrected, and a checkpoint's correction is by the checkpoint", async () => {
    const { s, c, d, ps } = await corrected()
    const moduleId = course(s.courseId).course.modules[1].id
    h.adopt(s.requestId, FIXTURE, {
      lessonErrors: [
        {
          lesson: c,
          passage: ps[0],
          issue: "Again.",
          right: "The right claim, spelled out.",
        },
        {
          lesson: d,
          passage: passages(s.courseId, d, 1)[0],
          issue: "Wrong.",
          right: "The checkpoint's claim.",
        },
      ],
    })
    const id = queuePartByHand(
      h.db,
      course(s.courseId),
      "checkpoint",
      moduleId,
      "r1",
      h.clock.t
    )
    expect(id).not.toBeNull()
    await h.drain()
    expect(loadBuild(h.db, id!).state).toBe("done")
    const list = corrections(s.courseId)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({
      lesson: c,
      passage: ps[0],
      by: `lesson-${d}`,
    })
    expect(list[1]).toMatchObject({ lesson: d, by: `checkpoint-${moduleId}` })
    const dir = live(s.courseId, "_audit", `checkpoint-${moduleId}`)
    const file = readdirSync(dir).find((f) => /^errors-/.test(f))!
    const errors = (
      parse(readFileSync(join(dir, file), "utf8"), { schema: "failsafe" }) as {
        errors: { reason?: string }[]
      }
    ).errors
    expect(errors.map((e) => e.reason)).toEqual([
      "already corrected",
      undefined,
    ])
    // The checkpoint's Write was given the lesson's correction (FR-004).
    const write = h.calls.find(
      (x) => x.buildId === id && x.task === "write the checkpoint"
    )!
    expect(write.input).toContain("The right claim, spelled out.")
    expect(write.input).toContain(ps[0])
  }, 120_000)

  it("shows no correction of a build whose publication stopped before its commit, and a retry leaves one entry", async () => {
    let armed = false
    let seen: { entries: number; shown: number } | null = null
    h = createHarness({
      corrections: true,
      publisher: (deps) =>
        appPublisher({
          ...deps,
          fault: () => {
            if (!armed) return
            armed = false
            const courseId = readBuiltManifest(h.roots.built)[0].id
            const dir = live(courseId)
            const listedNow = new Set(
              (
                JSON.parse(readFileSync(join(dir, "built.json"), "utf8")) as {
                  built: { kind: string; id: string }[]
                }
              ).built.map((b) => `${b.kind}-${b.id}`)
            )
            seen = {
              entries: corrections(courseId).length,
              shown: readCorrections(dir, listedNow).length,
            }
            throw new Error("fault: the publication stops here")
          },
        }),
    })
    const r = h.submit(FIXTURE)
    h.db
      .update(build)
      .set({ targetKind: "outline" })
      .where(eq(build.id, r.buildId))
      .run()
    await h.drain()
    const courseId = loadBuild(h.db, r.buildId).courseId!
    const s = { requestId: r.requestId, courseId }
    const [, b, c, d] = course(courseId).course.modules.flatMap(
      (m) => m.lessons
    )
    await buildLesson(s, b)
    await buildLesson(s, c)
    armed = true // the next part publication stops after its corrections are written
    const built = await buildLesson(s, d, {
      lessonErrors: [
        { lesson: c, passage: passages(courseId, c, 1)[0], issue: "Wrong." },
      ],
    })
    // The publication stopped after writing the file: the build is paused.
    expect(built.state).toBe("paused")
    // At the fault the file held the entry and the loader showed none.
    expect(seen).toEqual({ entries: 1, shown: 0 })
    // Continue: the retry publishes, and the file still holds one entry.
    applyEvent(h.db, built.buildId, { type: "continue" }, h.clock.t)
    h.runner.approveRepeat(built.buildId)
    await h.drain()
    expect(loadBuild(h.db, built.buildId).state).toBe("done")
    // After the retry: exactly one entry, shown once.
    expect(corrections(courseId)).toHaveLength(1)
    const listed = new Set(
      (
        JSON.parse(readFileSync(live(courseId, "built.json"), "utf8")) as {
          built: { kind: string; id: string }[]
        }
      ).built.map((x) => `${x.kind}-${x.id}`)
    )
    expect(readCorrections(live(courseId), listed)).toHaveLength(1)
  }, 120_000)

  it("leaves no correction on the lesson of a build that fails its publication", async () => {
    const s = await started()
    const [, b, c, d] = s.lessons
    await buildLesson(s, b)
    await buildLesson(s, c)
    const base = h
    h.restart({
      publisher: (deps) => {
        const real = appPublisher(deps)
        return async (x) => {
          // The new lesson is no longer in the live outline: the course with it fails its checks.
          const yaml = live(s.courseId, "course.yaml")
          writeFileSync(
            yaml,
            readFileSync(yaml, "utf8").replaceAll(d, `${d}-gone`)
          )
          return real(x)
        }
      },
    })
    void base
    const built = await buildLesson(s, d, {
      lessonErrors: [
        { lesson: c, passage: passages(s.courseId, c, 1)[0], issue: "Wrong." },
      ],
    })
    expect(built.state).toBe("not_built")
    expect(corrections(s.courseId)).toEqual([])
  }, 120_000)

  it("is in a backup, passes the course checks and goes with the course", async () => {
    const { s } = await corrected()
    expect(
      validateCourse(s.courseId, {
        root: h.roots.built,
        publish: true,
      }).findings.filter((f) => f.level === "error")
    ).toEqual([])
    const dir = mkdtempSync(join(tmpdir(), "plato-corr-"))
    try {
      const dest = join(dir, "backup")
      backup(h.dbPath, h.roots.built, dest)
      expect(
        readFileSync(
          join(dest, BACKUP_BUILT, "courses", s.courseId, "corrections.yaml"),
          "utf8"
        )
      ).toBe(readFileSync(live(s.courseId, "corrections.yaml"), "utf8"))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const requestId = readBuiltManifest(h.roots.built).find(
      (e) => e.id === s.courseId
    )!.requestId!
    expect(requestId).toBeTruthy()
    expect(
      await deleteCourse(
        {
          db: h.db,
          runner: h.runner,
          roots: h.roots,
          sources: h.sources,
          now: () => h.clock.t,
        },
        s.courseId
      )
    ).toEqual({ ok: true })
    expect(existsSync(live(s.courseId, "corrections.yaml"))).toBe(false)
  }, 120_000)
})

describe("appending corrections (D19)", () => {
  const entry = (passage: string, by: string) => ({
    lesson: "key-exchange",
    passage,
    right: "What is right.",
    source: "src-rsa",
    exercises: [],
  })
  const read = (dir: string) =>
    (
      parse(readFileSync(join(dir, "corrections.yaml"), "utf8"), {
        schema: "failsafe",
      }) as { corrections: { passage: string; by: string }[] }
    ).corrections.map((c) => `${c.by}:${c.passage}`)

  it("adds what is not there for that target, one entry per passage, and nothing twice", () => {
    const dir = mkdtempSync(join(tmpdir(), "plato-append-"))
    try {
      const at = "2026-12-12T10:00:00.000Z"
      appendCorrections(dir, [entry("P1", "x")], "lesson-a", at)
      // A retry with one more for the same lesson and target: the first is not added again, the second is.
      appendCorrections(
        dir,
        [entry("P1", "x"), entry("P2", "x")],
        "lesson-a",
        at
      )
      expect(read(dir)).toEqual(["lesson-a:P1", "lesson-a:P2"])
      // The same passage by another target is another correction (it is a different report).
      appendCorrections(dir, [entry("P1", "x")], "checkpoint-m", at)
      expect(read(dir)).toEqual([
        "lesson-a:P1",
        "lesson-a:P2",
        "checkpoint-m:P1",
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
