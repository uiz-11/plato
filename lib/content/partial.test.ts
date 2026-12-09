import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { parse, stringify } from "yaml"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  addFiles,
  CHECKPOINTS,
  EVERYTHING,
  LESSONS,
  PARTIAL_ID,
  partialRoot,
  publish,
  type Target,
} from "@/test/partial"

import { clearContentCache, getCourse, loadCourseDir } from "./load"
import { validateCourse } from "./validate"

// Partial courses (v1.2 T001; decisions D1–D11).

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  clearContentCache()
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function make(targets: Target[] = []) {
  const root = partialRoot(targets)
  roots.push(root)
  return root
}

const dirOf = (root: string) => join(root, "courses", PARTIAL_ID)
const load = (root: string) => loadCourseDir(dirOf(root), null, root)

const errors = (root: string) =>
  validateCourse(PARTIAL_ID, { root, publish: true })
    .findings.filter((f) => f.level === "error")
    .map((f) => `${f.file.split(`${PARTIAL_ID}/`)[1]}: ${f.message}`)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any

function edit(root: string, file: string, fn: (d: Data) => void) {
  const path = join(dirOf(root), file)
  const data = parse(readFileSync(path, "utf8"))
  fn(data)
  writeFileSync(
    path,
    file.endsWith(".json") ? JSON.stringify(data) : stringify(data)
  )
}

function editText(root: string, file: string, from: RegExp, to: string) {
  const path = join(dirOf(root), file)
  const before = readFileSync(path, "utf8")
  const after = before.replace(from, to)
  expect(after).not.toBe(before)
  writeFileSync(path, after)
}

const [first, second] = LESSONS
const checkpoint = CHECKPOINTS[0]
const SYM = "lessons/symmetric-ciphers.yaml"
const SHARED = "checkpoints/shared-secrets.yaml"

describe("a partial course loads and validates", () => {
  it("with no lessons, one lesson, and everything", () => {
    for (const targets of [[], [first], EVERYTHING]) {
      const root = make(targets)
      expect(errors(root)).toEqual([])
      const c = load(root)
      const built = targets.filter((t) => t.kind === "lesson").map((t) => t.id)
      expect(c.lessons.map((l) => l.lesson.id)).toEqual(built)
      expect(c.outline.map((l) => [l.id, l.built])).toEqual(
        LESSONS.map((l) => [l.id, built.includes(l.id)])
      )
      expect(c.lessonCount).toBe(4)
    }
  })

  it("fills a built checkpoint and leaves the others empty", () => {
    const c = load(make([first, second, checkpoint]))
    expect([...c.checkpoints.keys()]).toEqual(["shared-secrets"])
    expect(c.course.modules.map((m) => m.checkpoint.length)).toEqual([6, 0])
    expect(c.checkpoints.get("shared-secrets")!.map((e) => e.id)).toEqual(
      c.course.modules[0].checkpoint
    )
  })

  it("keeps one length from the outline to the last publication", () => {
    const root = make()
    const empty = load(root)
    expect(empty.lengthSeconds).toBe(
      empty.outline.reduce((sum, l) => sum + l.minutes, 0) * 60
    )
    publish(root, first, [first])
    expect(load(root).lengthSeconds).toBe(empty.lengthSeconds)
    expect(load(make(EVERYTHING)).lengthLabel).toBe(empty.lengthLabel)
  })

  it("hides a lesson and a checkpoint that built.json does not list", () => {
    const root = make([first])
    addFiles(root, second)
    addFiles(root, checkpoint)
    const c = load(root)
    expect(c.lessons.map((l) => l.lesson.id)).toEqual([first.id])
    expect(c.checkpoints.size).toBe(0)
    // The validator checks the folder as it is about to be published.
    expect(errors(root)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"hash-functions" is not listed in built.json'),
        expect.stringContaining("only the checkpoints built.json lists"),
      ])
    )
  })

  it("gives a v1 course the same outline and checkpoints", () => {
    const c = loadCourseDir(
      join("e2e/fixtures/content/courses", PARTIAL_ID),
      null,
      "e2e/fixtures/content"
    )
    expect(c.outline.every((l) => l.built && l.minutes > 0)).toBe(true)
    expect(c.outline.map((l) => l.id)).toEqual(LESSONS.map((l) => l.id))
    expect(c.checkpoints.get("public-keys")!.map((e) => e.id)).toEqual(
      c.course.modules[1].checkpoint
    )
  })

  it("re-reads a published course when built.json changes", () => {
    const root = make()
    vi.stubEnv("NODE_ENV", "production")
    const open = () => getCourse(PARTIAL_ID, { root })!.lessons.length
    expect(open()).toBe(0)
    publish(root, first, [first])
    expect(open()).toBe(1)
  })
})

type Case = [
  name: string,
  built: Target[],
  change: (root: string) => void,
  message: string,
]

const course = (fn: (d: Data) => void) => (root: string) =>
  edit(root, "course.yaml", fn)
const lesson = (fn: (d: Data) => void) => (root: string) => edit(root, SYM, fn)
const list = (fn: (d: Data) => void) => (root: string) =>
  edit(root, "built.json", fn)

const REFUSED: Case[] = [
  // The outline, which nothing can fix later (D3, D6).
  ["outline order", [], course((d) => d.lessonOutlines.reverse()), "in order"],
  [
    "checkpoint ids in the outline",
    [],
    course((d) => (d.modules[0].checkpoint = ["x-a"])),
    "must be [] in an outline",
  ],
  [
    "unknown key question in the outline",
    [],
    course((d) => d.lessonOutlines[1].keyQuestions.push("q5")),
    'unknown key question "q5"',
  ],
  [
    "a key question no lesson advances",
    [],
    course((d) => d.keyQuestions.push({ id: "q5", text: "Why?" })),
    "q5 is advanced by no lesson",
  ],
  [
    "an id used twice in the outline",
    [],
    course((d) => (d.lessonOutlines[1].concepts[0].id = d.sources[0].id)),
    "is used more than once",
  ],
  [
    "too few concepts",
    [],
    course((d) => d.lessonOutlines[1].concepts.splice(2)),
    ">=3",
  ],
  [
    "Markdown in an outline title",
    [],
    course((d) => (d.lessonOutlines[1].title = "Using `hash`")),
    "plain text, not Markdown",
  ],
  [
    "Markdown in an outline statement",
    [],
    course((d) => (d.lessonOutlines[1].concepts[0].statement = "$x$ is one")),
    "plain text, not Markdown",
  ],
  [
    "unknown source in the outline",
    [],
    course((d) => d.lessonOutlines[1].sources.push("src-nope")),
    'unknown source "src-nope"',
  ],
  [
    "a source nobody names",
    [],
    course((d) => d.sources.push({ ...d.sources[0], id: "src-spare" })),
    "named by no lesson",
  ],
  [
    "a module over twelve lessons",
    [],
    course((d) => {
      const extra = Array.from({ length: 11 }, (_, i) => `extra-${i}`)
      d.modules[1].lessons.push(...extra)
      d.lessonOutlines.push(
        ...extra.map((id) => ({
          ...d.lessonOutlines[3],
          id,
          concepts: [1, 2, 3].map((n) => ({
            id: `${id}-c${n}`,
            statement: "A statement.",
          })),
        }))
      )
    }),
    "at most 12 lessons",
  ],
  [
    "two modules with one id",
    [],
    course((d) => (d.modules[1].id = d.modules[0].id)),
    'module "shared-secrets" is listed twice',
  ],
  // built.json itself (D2, D9).
  [
    "no built.json",
    [],
    (root) => rmSync(join(dirOf(root), "built.json")),
    "file not found",
  ],
  [
    "a target listed twice",
    [first],
    list((d) => d.built.push(d.built[0])),
    "is listed twice",
  ],
  [
    "a target the outline lacks",
    [],
    list((d) =>
      d.built.push({
        kind: "checkpoint",
        id: "symmetric-ciphers",
        publishedAt: "2026-12-01T00:00:00Z",
      })
    ),
    'no module "symmetric-ciphers"',
  ],
  [
    "a listed lesson without files",
    [first],
    (root) => rmSync(join(dirOf(root), "lessons/symmetric-ciphers.md")),
    "file not found",
  ],
  [
    "a listed checkpoint without its file",
    [first, second, checkpoint],
    (root) => rmSync(join(dirOf(root), SHARED)),
    "file not found",
  ],
  // A built lesson (D4, D7).
  [
    "another title",
    [first],
    lesson((d) => (d.title = "Another")),
    "the title must match",
  ],
  [
    "other key questions",
    [first],
    lesson((d) => (d.keyQuestions = ["q4"])),
    "the key questions must match",
  ],
  [
    "another concept statement",
    [first],
    lesson((d) => (d.concepts[0].statement = "Something else.")),
    "concept ids and statements must match",
  ],
  [
    "a checkpoint exercise in the lesson",
    [first],
    lesson((d) => (d.exercises[0].pool = "checkpoint")),
    "an in-app lesson has no checkpoint exercises",
  ],
  [
    "a source the entry does not name",
    [first],
    course((d) => d.lessonOutlines[0].sources.splice(0, 1)),
    "outline entry does not name",
  ],
  [
    "none of the entry's sources",
    [first],
    (root) => {
      for (const file of ["lessons/symmetric-ciphers.md", SYM]) {
        const path = join(dirOf(root), file)
        writeFileSync(
          path,
          readFileSync(path, "utf8").replace(/:cite\[[^\]]+\]/g, ":general")
        )
      }
    },
    "at least one source its outline entry names",
  ],
  [
    "no hook before the outline's last lesson",
    [first],
    lesson((d) => delete d.hook),
    "except the course's last has a hook",
  ],
  [
    "a guess taking an unbuilt lesson's concept id",
    [first],
    (root) => {
      const outline = parse(
        readFileSync(join(dirOf(root), "course.yaml"), "utf8")
      ).lessonOutlines
      const taken = outline[1].concepts[0].id
      const guess = parse(readFileSync(join(dirOf(root), SYM), "utf8"))
        .guesses[0].id
      edit(root, SYM, (d) => (d.guesses[0].id = taken))
      editText(
        root,
        "lessons/symmetric-ciphers.md",
        new RegExp(`#${guess}\\b`),
        `#${taken}`
      )
    },
    "is used more than once",
  ],
  // A built checkpoint (D7).
  [
    "a checkpoint before its module's lessons",
    [first, second, checkpoint],
    (root) => {
      list((d) => d.built.splice(1, 1))(root)
      for (const ext of ["md", "yaml"])
        rmSync(join(dirOf(root), `lessons/${second.id}.${ext}`))
    },
    "needs every lesson of its module built",
  ],
  [
    "a short checkpoint",
    [first, second, checkpoint],
    (root) => edit(root, SHARED, (d) => d.exercises.splice(5)),
    "checkpoint has 6–12 exercises",
  ],
  [
    "a review exercise in a checkpoint",
    [first, second, checkpoint],
    (root) => edit(root, SHARED, (d) => (d.exercises[0].pool = "review")),
    "in the review pool",
  ],
  [
    "a checkpoint citing another module's source",
    [first, second, checkpoint],
    (root) =>
      edit(root, SHARED, (d) => {
        d.exercises[0].explanation += " :cite[src-other]"
      }),
    "which no lesson of the module names",
  ],
  [
    "an unknown concept in a checkpoint",
    [first, second, checkpoint],
    (root) => edit(root, SHARED, (d) => (d.exercises[0].concepts = ["c-nope"])),
    'unknown concept "c-nope"',
  ],
  [
    "a checkpoint exercise taking a lesson's exercise id",
    [first, second, checkpoint],
    (root) => {
      const taken = parse(readFileSync(join(dirOf(root), SYM), "utf8"))
        .exercises[0].id
      edit(root, SHARED, (d) => (d.exercises[0].id = taken))
    },
    "is used more than once",
  ],
  [
    "a checkpoint exercise taking an unbuilt lesson's concept id",
    [first, second, checkpoint],
    (root) => {
      const taken = load(root).outline.find((l) => !l.built)!.concepts[0].id
      edit(root, SHARED, (d) => (d.exercises[0].id = taken))
    },
    "is used more than once",
  ],
  [
    "Markdown in a checkpoint short answer's checklist",
    [first, second, checkpoint],
    (root) =>
      edit(root, SHARED, (d) => {
        const short = d.exercises.find((e: Data) => e.type === "short")
        short.checklist[0] = "Names the `key`"
      }),
    "plain text, not Markdown",
  ],
  // Audit folders (D10).
  [
    "a missing audit folder",
    [first],
    (root) =>
      rmSync(join(dirOf(root), "_audit/lesson-symmetric-ciphers"), {
        recursive: true,
      }),
    "claims.yaml: file not found",
  ],
  [
    "a lesson's source with no claim",
    [first],
    (root) =>
      edit(root, "_audit/lesson-symmetric-ciphers/claims.yaml", (d) => {
        d.claims = []
      }),
    "no claim checks",
  ],
  [
    "a checkpoint exercise nobody solved",
    [first, second, checkpoint],
    (root) =>
      edit(root, "_audit/checkpoint-shared-secrets/blind-solve.yaml", (d) =>
        d.exercises.splice(0, 1)
      ),
    "no entry for exercise",
  ],
  [
    "an error report on an unknown lesson",
    [first],
    (root) =>
      writeFileSync(
        join(dirOf(root), "_audit/lesson-symmetric-ciphers/errors-b1.yaml"),
        stringify({
          errors: [{ lesson: "nope", passage: "A.", issue: "Wrong." }],
        })
      ),
    'unknown lesson "nope"',
  ],
  // The figures `built.json` lists for the backup (D23).
  [
    "a figure its entry does not list",
    LESSONS.slice(2, 3),
    (root) => edit(root, "built.json", (d) => delete d.built[0].assets),
    "lists the assets [] but uses [paint-mixing.svg]",
  ],
  [
    "a listed figure the lesson does not use",
    [first],
    (root) =>
      edit(root, "built.json", (d) => (d.built[0].assets = ["other.svg"])),
    "lists the assets [other.svg] but uses []",
  ],
  [
    "another figure in place of the one used",
    LESSONS.slice(2, 3),
    (root) =>
      edit(root, "built.json", (d) => (d.built[0].assets = ["other.svg"])),
    "lists the assets [other.svg] but uses [paint-mixing.svg]",
  ],
  [
    "a figure listed beside the one used",
    LESSONS.slice(2, 3),
    (root) =>
      edit(root, "built.json", (d) => d.built[0].assets.push("other.svg")),
    "lists the assets [paint-mixing.svg, other.svg]",
  ],
]

describe("a partial course that breaks a publication check is refused", () => {
  it.each(REFUSED)("%s", (_name, built, change, message) => {
    const root = make(built)
    expect(errors(root)).toEqual([])
    change(root)
    expect(errors(root)).toEqual(
      expect.arrayContaining([expect.stringContaining(message)])
    )
  })
})

// A build may change only its own files, so its findings must name them.
describe("a finding names the file the build wrote", () => {
  const found = (root: string, message: string) =>
    errors(root).filter((e) => e.includes(message))
  const onCheckpoint = /^checkpoints\/shared-secrets\.yaml: /

  it.each([
    [
      "its size",
      (d: Data) => d.exercises.splice(5),
      "checkpoint has 6–12 exercises",
    ],
    [
      "a wrong pool",
      (d: Data) => (d.exercises[0].pool = "review"),
      "checkpoints use checkpoint exercises only",
    ],
    [
      "a lesson without an exercise",
      (d: Data) => {
        for (const e of d.exercises) e.concepts = [d.exercises[0].concepts[0]]
      },
      "has no exercise on lesson",
    ],
  ])("for a checkpoint: %s", (_name, change, message) => {
    const root = make([first, second, checkpoint])
    edit(root, SHARED, change)
    const list = found(root, message)
    expect(list.length).toBeGreaterThan(0)
    for (const e of list) expect(e).toMatch(onCheckpoint)
  })

  // Both orders: the answer follows publication, not the syllabus.
  it.each([
    [first, second],
    [second, first],
  ])("for a repeated id: the target published last", (earlier, later) => {
    const root = make([earlier, later])
    const file = (t: Target, ext: string) => `lessons/${t.id}.${ext}`
    const guessOf = (t: Target) =>
      parse(readFileSync(join(dirOf(root), file(t, "yaml")), "utf8")).guesses[0]
        .id
    const taken = guessOf(earlier)
    const guess = guessOf(later)
    edit(root, file(later, "yaml"), (d) => (d.guesses[0].id = taken))
    editText(root, file(later, "md"), new RegExp(`#${guess}\\b`), `#${taken}`)
    expect(found(root, "is used more than once")).toEqual([
      expect.stringContaining(`${file(later, "yaml")}: `),
    ])
  })

  it("for a checkpoint claim under a lesson no citing exercise is on", () => {
    const root = make([first, second, checkpoint])
    edit(root, SHARED, (d) => {
      d.exercises[0].explanation += " :cite[src-shannon]"
    })
    const own = parse(readFileSync(join(dirOf(root), SHARED), "utf8"))
      .exercises.filter((e: Data) => e.explanation.includes("src-shannon"))
      .flatMap((e: Data) => e.concepts)
    const outline = load(root).outline.slice(0, 2)
    const other = outline.find(
      (l) => !l.concepts.some((x) => own.includes(x.id))
    )!
    edit(root, "_audit/checkpoint-shared-secrets/claims.yaml", (d) => {
      d.claims.push({
        lesson: other.id,
        claim: "A claim.",
        source: "src-shannon",
        locator: "§1",
        verdict: "confirmed",
      })
    })
    expect(errors(root)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`no exercise on "${other.id}" cites`),
      ])
    )
  })
})

describe("the contested label waits for the last lesson (D8)", () => {
  function contested(targets: Target[]) {
    const root = make(targets)
    edit(root, "course.yaml", (d) => {
      d.policies.push("contested")
      d.sources.forEach((s: Data, i: number) => (s.position = `View ${i % 2}`))
    })
    for (const t of targets) {
      for (const ext of ["md", "yaml"]) {
        const path = join(dirOf(root), `lessons/${t.id}.${ext}`)
        writeFileSync(
          path,
          readFileSync(path, "utf8").replaceAll(":contested[", ":uncertain[")
        )
      }
    }
    return root
  }
  const label = "at least one :contested"

  it("is not asked of a partial course", () => {
    expect(errors(contested(LESSONS.slice(0, 3))).join()).not.toContain(label)
  })

  it("falls on the lesson published last", () => {
    const order = [LESSONS[0], LESSONS[1], LESSONS[3], LESSONS[2]]
    const found = errors(contested(order)).filter((e) => e.includes(label))
    expect(found).toEqual([expect.stringMatching(/^lessons\/key-exchange\.md/)])
  })
})

it("accepts an error report about another lesson", () => {
  const root = make([first])
  mkdirSync(join(dirOf(root), "_audit/lesson-hash-functions"), {
    recursive: true,
  })
  writeFileSync(
    join(dirOf(root), "_audit/lesson-symmetric-ciphers/errors-b1.yaml"),
    stringify({
      errors: [{ lesson: second.id, passage: "A.", issue: "Wrong." }],
    })
  )
  expect(errors(root)).toEqual([])
})
