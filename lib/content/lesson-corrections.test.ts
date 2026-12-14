// The corrections a course loads and a lesson shows (v1.5 T003, D25).

import { rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { stringify } from "yaml"

import { LESSONS, PARTIAL_ID, partialRoot } from "@/test/partial"

import { lessonCorrections } from "./lesson-corrections"
import { reviewVersions } from "@/lib/engine/schedule"

import { loadCourseDir } from "./load"

let root = ""
afterEach(() => rmSync(root, { recursive: true, force: true }))

const [first, second, third] = LESSONS

function course(corrections: unknown[] | null) {
  root = partialRoot([first, second])
  const dir = join(root, "courses", PARTIAL_ID)
  if (corrections)
    writeFileSync(join(dir, "corrections.yaml"), stringify({ corrections }))
  return loadCourseDir(dir, null, root, "built")
}

const entry = (passage: string, by: string, lesson = first.id) => ({
  lesson,
  passage,
  right: "The right claim, with _emphasis_.",
  source: "src-shannon",
  exercises: [],
  by,
  at: "2026-12-12T10:00:00.000Z",
})

describe("loading corrections (D25)", () => {
  it("has none without a file, and none for a course that is not in-app", () => {
    expect(course(null).corrections).toEqual([])
    expect(
      loadCourseDir(
        join(process.cwd(), "e2e/fixtures/content/courses", PARTIAL_ID),
        null,
        join(process.cwd(), "e2e/fixtures/content")
      ).corrections
    ).toEqual([])
  })

  it("keeps the corrections whose target the built manifest lists, in the file's order", () => {
    const c = course([
      entry("one", `lesson-${second.id}`),
      entry("two", `lesson-${third.id}`), // not built: shows nothing yet
      entry("three", `lesson-${first.id}`),
    ])
    expect(c.corrections.map((x) => x.passage)).toEqual(["one", "three"])
  })
})

describe("lessonCorrections", () => {
  it("gives each passage's range in the brief, what is right as a sentence and the source's number", () => {
    const probe = course(null)
    const md = probe.lessonsById.get(first.id)!.brief
    // The schema trims a passage, so take one with no space at either end.
    const passage = md.slice(40, 90).trim()
    const at = md.indexOf(passage)
    expect(md.indexOf(passage, at + 1)).toBe(-1)
    const c = course([entry(passage, `lesson-${second.id}`)])
    const [view] = lessonCorrections(c, first.id)
    expect([view.start, view.end]).toEqual([at, at + passage.length])
    expect(view.id).toBe("correction-1")
    expect(view.number).toBe(c.sourceNumbers.get("src-shannon"))
    expect(JSON.stringify(view.right)).toContain("emphasis")
    expect(lessonCorrections(c, second.id)).toEqual([])
    // Memoized with the loaded course.
    expect(lessonCorrections(c, first.id)).toBe(lessonCorrections(c, first.id))
  })

  it("leaves out a passage that is not in the brief exactly once", () => {
    const probe = course(null)
    const md = probe.lessonsById.get(first.id)!.brief
    const twice = "the "
    expect(md.split(twice).length).toBeGreaterThan(2)
    const c = course([
      entry(twice, `lesson-${second.id}`),
      entry("A sentence the lesson does not have.", `lesson-${second.id}`),
    ])
    expect(c.corrections).toHaveLength(2)
    expect(lessonCorrections(c, first.id)).toEqual([])
  })
})

describe("affected exercises (v1.5 T004, D31, D32)", () => {
  const at = "2026-12-12T10:00:00.000Z"
  const flagged = (c: ReturnType<typeof course>) =>
    c.lessonsById
      .get(first.id)!
      .lesson.exercises.filter((e) => e.affectedAt)
      .map((e) => [e.id, e.affectedAt])

  it("flags the exercises a correction names, at its earliest `at`", () => {
    const c = course([
      {
        ...entry("one key", "lesson-hash-functions"),
        exercises: [
          "e-shared-key-review",
          "e-kerckhoffs-review",
          "x-secrets-key", // a checkpoint exercise: never flagged (D34)
          "nope",
        ],
        at: "2026-12-12T12:00:00.000Z",
      },
      {
        ...entry("Because there are only 26", "lesson-hash-functions"),
        exercises: ["e-shared-key-review"],
        at,
      },
    ])
    expect(flagged(c)).toEqual([
      ["e-shared-key-review", at],
      ["e-kerckhoffs-review", "2026-12-12T12:00:00.000Z"],
    ])
    // Nothing of another lesson, and no checkpoint exercise, is flagged.
    expect(
      c.lessonsById.get(second.id)!.lesson.exercises.filter((e) => e.affectedAt)
    ).toEqual([])
    for (const list of c.checkpoints.values())
      expect(list.filter((e) => e.affectedAt)).toEqual([])
  })

  it("flags nothing without a correction, and ignores an authored value", () => {
    expect(flagged(course(null))).toEqual([])
    expect(
      flagged(course([entry("one key", "lesson-hash-functions")]))
    ).toEqual([])
  })

  it("leaves a flagged exercise out of a concept's review versions", () => {
    const concept = "c-shared-key"
    const all = course(null)
    const lesson = all.lessonsById.get(first.id)!.lesson
    const before = reviewVersions(lesson, concept).filter(
      (v) => v.kind === "exercise"
    )
    expect(before.length).toBeGreaterThan(0)
    const c = course([
      {
        ...entry("one key", "lesson-hash-functions"),
        exercises: before.map((v) => (v as { exerciseId: string }).exerciseId),
      },
    ])
    const after = reviewVersions(c.lessonsById.get(first.id)!.lesson, concept)
    expect(after.filter((v) => v.kind === "exercise")).toEqual([])
    // The recall prompts stay.
    expect(after.filter((v) => v.kind === "prompt").length).toBe(
      reviewVersions(lesson, concept).filter((v) => v.kind === "prompt").length
    )
  })
})
