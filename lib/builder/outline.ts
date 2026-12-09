// The outline step of an outline build (v1.2 T004; decisions D26, D27): code
// writes `course.yaml` from what the earlier gates agreed, and there is no
// Write stage to repair it, so every check runs where the model can still
// change the text.

import { rmSync } from "node:fs"
import { join } from "node:path"

import { stringify } from "yaml"

import { plainTextMarkup, validateCourse } from "@/lib/content/validate"

import { AMOUNT_RULE, unescapedAmounts } from "./amounts"
import { findingProblem, type Problem } from "./gates"
import type {
  KeptSource,
  KeyQuestionsOut,
  ScopeOut,
  SourcesOut,
} from "./outputs"
import type { Workspace } from "./workspace"

/** Plain text is shown as written, so `\$` there has one fix (v1.1 D22). */
const unescape = (text: string) => text.replace(/(?<!\\)\\(?=\$)/g, "")

export const plainKeyQuestions = (out: KeyQuestionsOut): KeyQuestionsOut => ({
  ...out,
  title: unescape(out.title),
  questions: out.questions.map(unescape),
})

export const plainScope = (out: ScopeOut): ScopeOut => ({
  ...out,
  coverLabel: unescape(out.coverLabel),
  modules: out.modules.map((m) => ({
    ...m,
    title: unescape(m.title),
    lessons: m.lessons.map((l) => ({
      ...l,
      title: unescape(l.title),
      concepts: l.concepts.map((k) => ({
        ...k,
        statement: unescape(k.statement),
      })),
    })),
  })),
})

export const plainSources = (out: SourcesOut): SourcesOut => ({
  ...out,
  sources: out.sources.map((s) => ({
    ...s,
    title: unescape(s.title),
    publisher: unescape(s.publisher),
    position: s.position === null ? null : unescape(s.position),
  })),
})

function markup(
  fields: [name: string, value: string | null, codeSpans?: boolean][]
): Problem[] {
  return fields.flatMap(([name, value, codeSpans]) => {
    const found = value && plainTextMarkup(value, { codeSpans })
    return found
      ? [{ message: `${name} is plain text but has ${found}`, files: [] }]
      : []
  })
}

/** The title and key questions, which no stage after Key questions changes. */
export const keyQuestionText = (kq: KeyQuestionsOut) =>
  markup([
    ["The title", kq.title],
    ...kq.questions.map((q, i): [string, string] => [
      `Key question ${i + 1}`,
      q,
    ]),
  ])

/** What Research's proposal puts in the outline as it is. */
export const sourceText = (out: SourcesOut) =>
  markup(
    out.sources.flatMap((s): [string, string | null, boolean?][] => [
      // A title reproduces the source's own, backticks and all.
      [`The title of ${s.url}`, s.title, false],
      [`The publisher of ${s.url}`, s.publisher],
      [`The position of ${s.url}`, s.position],
    ])
  )

/** The ids Scope chose, which no source id may repeat. */
export const scopeIds = (s: ScopeOut): string[] =>
  s.modules.flatMap((m) => [
    m.id,
    ...m.lessons.flatMap((l) => [l.id, ...l.concepts.map((k) => k.id)]),
  ])

type OutlineSource = Pick<
  KeptSource,
  "id" | "url" | "title" | "publisher" | "date" | "position" | "keyQuestions"
>

export interface OutlineInput {
  courseId: string
  requestId: string
  /** `YYYY-MM`. */
  asOf: string
  kq: KeyQuestionsOut
  scope: ScopeOut
  sources: readonly OutlineSource[]
}

/**
 * `course.yaml` of an outline (D26). A lesson gets the sources that share one
 * of its key questions; a source with none of the course's goes to every
 * lesson, so each is named by one.
 */
export function outlineCourse(x: OutlineInput) {
  const { kq, scope } = x
  const qids = kq.questions.map((_, i) => `q${i + 1}`)
  const general = (s: OutlineSource) =>
    !s.keyQuestions.some((q) => qids.includes(q))
  const lessons = scope.modules.flatMap((m) => m.lessons)
  return {
    schemaVersion: 1,
    id: x.courseId,
    requestId: x.requestId,
    title: kq.title,
    coverLabel: scope.coverLabel,
    kind: scope.kind,
    asOf: x.asOf,
    outOfScope: scope.outOfScope,
    ...(scope.policyNote ? { policyNote: scope.policyNote } : {}),
    policies: kq.policies,
    keyQuestions: kq.questions.map((text, i) => ({ id: qids[i], text })),
    modules: scope.modules.map((m) => ({
      id: m.id,
      title: m.title,
      lessons: m.lessons.map((l) => l.id),
      checkpoint: [],
    })),
    sources: x.sources.map((s) => ({
      id: s.id,
      group: "Reference",
      title: s.title,
      publisher: s.publisher,
      date: s.date,
      url: s.url,
      ...(s.position ? { position: s.position } : {}),
    })),
    lessonOutlines: lessons.map((l) => ({
      id: l.id,
      title: l.title,
      minutes: l.minutes,
      keyQuestions: l.keyQuestions,
      concepts: l.concepts,
      sources: x.sources
        .filter(
          (s) =>
            general(s) ||
            s.keyQuestions.some((q) => (l.keyQuestions as string[]).includes(q))
        )
        .map((s) => s.id),
    })),
  }
}

/**
 * Writes the outline's folder, `course.yaml` and an empty `built.json`, under
 * `root` in the workspace, and returns what the publication checks find.
 */
export function writeOutline(
  ws: Workspace,
  x: OutlineInput,
  root = ""
): Problem[] {
  const base = `${root}courses/${x.courseId}`
  ws.write(`${base}/course.yaml`, stringify(outlineCourse(x)))
  ws.write(`${base}/built.json`, '{ "built": [] }\n')
  return validateCourse(x.courseId, { root: join(ws.root, root) })
    .findings.filter((f) => f.level === "error")
    .map((f) => {
      const problem = findingProblem(f, x.courseId)
      // The model knows its sources by address, not by place in this list.
      const message = problem.message.replace(
        /sources\[(\d+)\]/,
        (all, i) => `${all} (${x.sources[Number(i)]?.url})`
      )
      return { ...problem, message }
    })
}

/** The Markdown fields, where two amounts would pair into a formula. */
function amounts(scope: ScopeOut): Problem[] {
  return (["outOfScope", "policyNote"] as const).flatMap((field) => {
    const found = unescapedAmounts(scope[field] ?? "")
    return found.length
      ? [
          {
            message: `${field}: unescaped amount "${found[0].text}". ${AMOUNT_RULE}`,
            files: [],
          },
        ]
      : []
  })
}

/**
 * Checks Scope's own text and ids on a draft outline, with stand-in sources
 * for the ones Research has yet to find.
 */
export function draftOutlineProblems(
  ws: Workspace,
  x: Omit<OutlineInput, "sources" | "courseId">
): Problem[] {
  // Two positions, as a contested course needs.
  const sources = ["a", "b"].map((position) => ({
    id: `stand-in-source-${position}`,
    url: `https://example.com/${position}`,
    title: "Stand-in",
    publisher: "Stand-in",
    date: "2000",
    position,
    keyQuestions: [],
  }))
  try {
    const draft = { ...x, courseId: x.scope.slug, sources }
    return [...writeOutline(ws, draft, "draft/"), ...amounts(x.scope)]
  } finally {
    rmSync(join(ws.root, "draft"), { recursive: true, force: true })
  }
}
