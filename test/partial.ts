import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { stringify } from "yaml"

import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import type { Exercise } from "@/lib/content/schema"

// The v1 fixture course rewritten in the in-app form (v1.2 T001): an outline,
// `built.json`, checkpoint files and one audit folder per built target.

export const PARTIAL_ID = "how-encryption-works"
const FIXTURES = join(process.cwd(), "e2e/fixtures/content")

export type Target = { kind: "lesson" | "checkpoint"; id: string }

export const LESSONS: Target[] = [
  "symmetric-ciphers",
  "hash-functions",
  "key-exchange",
  "signatures",
].map((id) => ({ kind: "lesson", id }))

export const CHECKPOINTS: Target[] = ["shared-secrets", "public-keys"].map(
  (id) => ({ kind: "checkpoint", id })
)

export const EVERYTHING = [...LESSONS, ...CHECKPOINTS]

/** The sources a lesson or exercise text cites. */
function cites(text: string): string[] {
  return [...text.matchAll(/:cite\[([^\]]+)\]/g)].flatMap((m) =>
    m[1].split(",").map((s) => s.trim())
  )
}

const source = () =>
  loadCourseDir(join(FIXTURES, "courses", PARTIAL_ID), null, FIXTURES)

/**
 * A content root holding the course with `targets` built, in that order. The
 * caller removes it.
 */
export function partialRoot(targets: Target[]): string {
  const root = mkdtempSync(join(tmpdir(), "plato-partial-"))
  cpSync(FIXTURES, root, { recursive: true })
  const dir = join(root, "courses", PARTIAL_ID)
  const full = source()

  // A lesson's sources: those it and its checkpoint exercises cite.
  const sources = new Map(
    full.lessons.map(({ lesson, brief, moduleId }) => [
      lesson.id,
      new Set(
        cites(
          brief +
            JSON.stringify(lesson) +
            JSON.stringify(full.checkpoints.get(moduleId))
        )
      ),
    ])
  )
  const outline = full.outline.map((l) => ({
    id: l.id,
    title: l.title,
    minutes: l.minutes,
    keyQuestions: l.keyQuestions,
    concepts: l.concepts,
    sources: [...sources.get(l.id)!],
  }))
  const named = new Set(outline.flatMap((l) => l.sources))
  writeFileSync(
    join(dir, "course.yaml"),
    stringify({
      ...full.course,
      modules: full.course.modules.map((m) => ({ ...m, checkpoint: [] })),
      // A source no lesson cites stays, named by the first lesson.
      lessonOutlines: outline.map((l, i) =>
        i
          ? l
          : {
              ...l,
              sources: [
                ...l.sources,
                ...full.course.sources
                  .map((s) => s.id)
                  .filter((id) => !named.has(id)),
              ],
            }
      ),
    })
  )

  rmSync(join(dir, "lessons"), { recursive: true })
  rmSync(join(dir, "assets"), { recursive: true, force: true })
  rmSync(join(dir, "_audit"), { recursive: true, force: true })
  mkdirSync(join(dir, "lessons"))
  writeBuilt(root, [])
  for (const [i, target] of targets.entries())
    publish(root, target, targets.slice(0, i + 1))
  return root
}

/** Adds one target's files, as a lesson or checkpoint publication does. */
export function publish(root: string, target: Target, built: Target[]) {
  const dir = join(root, "courses", PARTIAL_ID)
  addFiles(root, target)
  writeAudit(root, target)
  writeBuilt(root, built)
  return dir
}

/** The target's content files, without listing it in `built.json`. */
export function addFiles(root: string, { kind, id }: Target) {
  const dir = join(root, "courses", PARTIAL_ID)
  const full = source()
  if (kind === "checkpoint") {
    mkdirSync(join(dir, "checkpoints"), { recursive: true })
    writeFileSync(
      join(dir, "checkpoints", `${id}.yaml`),
      stringify({ id, exercises: full.checkpoints.get(id) })
    )
    return
  }
  const { lesson, brief } = full.lessonsById.get(id)!
  writeFileSync(
    join(dir, "lessons", `${id}.yaml`),
    stringify({
      ...lesson,
      exercises: lesson.exercises.filter((e) => e.pool !== "checkpoint"),
    })
  )
  writeFileSync(join(dir, "lessons", `${id}.md`), brief)
  const assets = join(full.dir, "assets")
  if (existsSync(assets))
    for (const name of readdirSync(assets))
      if (brief.includes(name)) {
        mkdirSync(join(dir, "assets"), { recursive: true })
        writeFileSync(
          join(dir, "assets", name),
          readFileSync(join(assets, name))
        )
      }
}

/** The figures a lesson's brief uses; a checkpoint has none. */
function figuresOf({ kind, id }: Target): string[] {
  if (kind !== "lesson") return []
  const { brief } = source().lessonsById.get(id)!
  return [...brief.matchAll(/^::figure\{src="([^"]+)"/gm)].map((m) => m[1])
}

export function writeBuilt(root: string, built: Target[]) {
  writeFileSync(
    join(root, "courses", PARTIAL_ID, "built.json"),
    JSON.stringify({
      built: built.map((t) => ({
        ...t,
        publishedAt: "2026-12-01T00:00:00Z",
        ...(figuresOf(t).length ? { assets: figuresOf(t) } : {}),
      })),
    })
  )
}

/** Audit files that satisfy the publish checks for one target. */
function writeAudit(root: string, { kind, id }: Target) {
  const dir = join(root, "courses", PARTIAL_ID)
  const full: LoadedCourse = source()
  const built = full.lessonsById.get(id)
  const exercises: Exercise[] =
    kind === "checkpoint"
      ? full.checkpoints.get(id)!
      : built!.lesson.exercises.filter((e) => e.pool !== "checkpoint")
  const text =
    kind === "checkpoint"
      ? JSON.stringify(exercises)
      : built!.brief + JSON.stringify({ ...built!.lesson, exercises })
  const lesson =
    kind === "lesson"
      ? id
      : full.course.modules.find((m) => m.id === id)!.lessons[0]
  const claims = [...new Set(cites(text))].map((s) => ({
    lesson,
    claim: "A claim.",
    source: s,
    locator: "§1",
    verdict: "confirmed",
  }))
  const verdict = (o: { id: string }, key: string) => ({
    option: o.id,
    verdict: o.id === key ? "defensible" : "indefensible",
  })
  const solved = exercises.flatMap((e): object[] => {
    if (e.type === "short") return []
    if (e.type === "fill") return [{ exercise: e.id, answer: e.accepted[0] }]
    const options =
      e.type === "spot"
        ? [
            ...e.sentences.map((o) => verdict(o, e.faulty)),
            ...e.fixes.map((o) => verdict(o, e.correctFix)),
          ]
        : e.options.map((o) => verdict(o, e.correct))
    return [{ exercise: e.id, options }]
  })
  const findings = ["consistency", "policy", "copyright"].map((area) => ({
    area,
    issue: "Checked.",
    resolution: "Nothing to change.",
  }))
  const audit = join(dir, "_audit", `${kind}-${id}`)
  mkdirSync(audit, { recursive: true })
  writeFileSync(join(audit, "claims.yaml"), stringify({ claims }))
  writeFileSync(
    join(audit, "blind-solve.yaml"),
    stringify({ exercises: solved })
  )
  writeFileSync(join(audit, "review.yaml"), stringify({ findings }))
}
