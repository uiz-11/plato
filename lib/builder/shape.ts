// The course YAML's shape as the Write and fix prompts show it (tasks T015,
// decision D21): an example the content schema accepts, its limits read from
// that schema, and the plain-text fields read from the validator.

import { Document, isScalar, isSeq, Scalar, visit } from "yaml"
import { z } from "zod"

import { Course, Lesson, SHORT_SAMPLE_MAX_WORDS } from "@/lib/content/schema"
import { coursePlainFields, lessonPlainFields } from "@/lib/content/validate"

export const EXAMPLE_COURSE: z.input<typeof Course> = {
  schemaVersion: 1,
  id: "tides-1a2b",
  requestId: "00000000-0000-4000-8000-000000000000",
  title: "Tides",
  coverLabel: "Tides",
  kind: "mini",
  asOf: "2026-01",
  outOfScope: "Tide tables.",
  policyNote: "Only for study.",
  policies: ["narrow"],
  keyQuestions: [
    { id: "q1", text: "Why do tides rise?" },
    { id: "q2", text: "Why two a day?" },
    { id: "q3", text: "What are spring tides?" },
  ],
  modules: [
    {
      id: "basics",
      title: "Basics",
      lessons: ["pull"],
      checkpoint: ["x-pull"],
    },
  ],
  sources: [
    {
      id: "src-a",
      group: "Reference",
      title: "Tides",
      publisher: "NOAA",
      date: "2024-01-31",
      url: "https://example.org/tides",
      position: "Textbook view",
    },
  ],
}

const option = (id: string) => ({ id, text: `Choice ${id.slice(-1)}` })
const options = [
  option("o-a"),
  { ...option("o-b"), misconception: "m-a" },
  option("o-c"),
]
const exercise = (id: string) => ({
  id,
  concepts: ["c-pull"],
  pool: "recall" as const,
  prompt: "A question?",
  explanation: "Why. :cite[src-a]",
  anchor: "a-pull",
})
const link = {
  title: "Further reading",
  url: "https://example.org/more",
  adds: "More detail",
  minutes: 5,
  level: "intro" as const,
}
const concept = (id: string) => ({
  id,
  statement: "One sentence.",
  recallPrompts: [{ prompt: "A question?", answer: "An answer." }],
})
const guess = (id: string) => ({
  id,
  prompt: "A guess?",
  options,
  correct: "o-a",
  why: "Because. :cite[src-a]",
})

export const EXAMPLE_LESSON: z.input<typeof Lesson> = {
  id: "pull",
  title: "The pull",
  keyQuestions: ["q1"],
  whyThisMatters: "It matters. :general[A reason.]",
  hook: { text: "What comes next?", keyQuestion: "q2" },
  concepts: [concept("c-pull"), concept("c-two"), concept("c-three")],
  guesses: [guess("g-a"), guess("g-b")],
  misconceptions: [{ id: "m-a", belief: "A belief.", correction: "Not so." }],
  beyond: {
    simplified: [
      {
        id: "s-a",
        text: "Simplified.",
        analogy: "an-a",
        links: [{ ...link, recommended: "q1" }],
      },
    ],
    notCovered: [
      { id: "n-a", topic: "A topic", why: "Out of scope", links: [link] },
    ],
  },
  exercises: [
    { ...exercise("e-mc"), type: "mc", options, correct: "o-a" },
    {
      ...exercise("e-scenario"),
      type: "scenario",
      scenario: "A situation.",
      options,
      correct: "o-a",
    },
    {
      ...exercise("e-fill"),
      prompt: "A kilogram is ___ grams.",
      type: "fill",
      accepted: ["1,000", "one thousand"],
    },
    {
      ...exercise("e-spot"),
      type: "spot",
      sentences: options,
      faulty: "o-a",
      fixes: [option("f-a"), { ...option("f-b"), misconception: "m-a" }],
      correctFix: "f-a",
    },
    {
      ...exercise("e-short"),
      type: "short",
      sample: "A short answer.",
      checklist: ["One point", "Another point"],
    },
  ],
}

interface Node {
  enum?: string[]
  minItems?: number
  maxItems?: number
  maxLength?: number
  properties?: Record<string, Node>
  items?: Node
  anyOf?: Node[]
  oneOf?: Node[]
}

/** Allowed values and limits read from the schema, keys that share one together. */
function limits(schema: z.ZodType): string[] {
  const found = new Map<string, Set<string>>()
  const add = (limit: string, path: string) =>
    found.set(limit, (found.get(limit) ?? new Set()).add(path))
  const walk = (n: Node, path: string) => {
    if (n.enum) add(n.enum.join(" | "), path)
    if (n.maxLength) add(`at most ${n.maxLength} characters`, path)
    const min = (n.minItems ?? 0) > 1 ? n.minItems : undefined
    // A checkpoint's minimum depends on the kind, so it is a rule below.
    if ((min || n.maxItems) && path !== "modules[].checkpoint")
      add(
        `${min ?? 0}${n.maxItems ? `–${n.maxItems}` : " or more"} items`,
        path
      )
    for (const [key, v] of Object.entries(n.properties ?? {}))
      walk(v, path ? `${path}.${key}` : key)
    if (n.items) walk(n.items, `${path}[]`)
    for (const v of [...(n.anyOf ?? []), ...(n.oneOf ?? [])]) walk(v, path)
  }
  walk(
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Node,
    ""
  )
  return [...found].map(
    ([limit, paths]) => `${[...paths].join(", ")}: ${limit}`
  )
}

/** The names of the example's plain-text fields, indexes dropped. */
const plainNames = (fields: { path: (string | number)[] }[]) => [
  ...new Set(
    fields.map((f) =>
      f.path
        .map((p) => (typeof p === "number" ? "[]" : `.${p}`))
        .join("")
        .slice(1)
    )
  ),
]

/** The keys whose lists hold ids or fixed values, safe to write on one line. */
const ID_LISTS = new Set([
  "keyQuestions",
  "lessons",
  "checkpoint",
  "concepts",
  "policies",
])

/**
 * Block YAML, with a list of ids on one line. Never a one-line map or list of
 * prose: a comma or `:cite[…]` there would break what copies it.
 */
function yaml(v: unknown): string {
  const doc = new Document(v, { aliasDuplicateObjects: false })
  visit(doc, {
    Pair(_key, pair) {
      if (isSeq(pair.value) && ID_LISTS.has(String(pair.key)))
        pair.value.flow = pair.value.items.every(isScalar)
    },
    // Quoted: dates, months and answers with a comma.
    Scalar(_key, node) {
      if (/^\d{4}-\d|\d,\d/.test(String(node.value)))
        node.type = Scalar.QUOTE_DOUBLE
    },
  })
  return doc.toString({
    lineWidth: 0,
    indent: 1,
    flowCollectionPadding: false,
  })
}

export const COURSE_SHAPE = `The YAML files have exactly these keys; any other key is refused. An example (its values are placeholders, and only one lesson and module are shown):
course.yaml:
${yaml(EXAMPLE_COURSE)}
lessons/<lesson-id>.yaml, one exercise of each type:
${yaml(EXAMPLE_LESSON)}
Optional keys: requestId, policyNote, sources[].position, hook, beyond.simplified[].analogy, links[].recommended, an option's misconception.
course.yaml values and limits:
${limits(Course).join("\n")}
Lesson values and limits:
${limits(Lesson).join("\n")}
exercises[].sample: at most ${SHORT_SAMPLE_MAX_WORDS} words
Write prose values as |- block scalars and quote values that look like numbers or dates.
Rules the example does not show: a module's checkpoint lists 6–12 exercise ids (4–12 in a mini-course); a concept's statement is one sentence; a fill prompt has exactly one blank, ___; at most one link of a lesson is recommended; in a contested course every source states its position, at least two different ones; a misconception goes on a wrong option only.
Plain-text fields (no Markdown, citations or math): course.yaml ${plainNames(coursePlainFields(Course.parse(EXAMPLE_COURSE), "")).join(", ")}; lesson ${plainNames(lessonPlainFields(Lesson.parse(EXAMPLE_LESSON), "")).join(", ")}.`
