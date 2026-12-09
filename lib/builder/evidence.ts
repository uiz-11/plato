// Audit evidence (plan: Shared course builder, In-app publication). Code
// keeps each piece of evidence with a hash of the content it covers, and
// reuses it only while that content is unchanged. A fix to one lesson
// therefore rechecks that lesson's claims, every exercise whose briefs it
// changed (checkpoints included), the review and the display check, and
// nothing else.

import { createHash } from "node:crypto"
import { join } from "node:path"

import type { Element, ElementContent, Root as HastRoot } from "hast"
import { stringify } from "yaml"

import { AUDIT_DIR, AUDIT_FILES } from "@/lib/content/audit"
import { loadCourseDir, type LoadedCourse } from "@/lib/content/load"
import {
  renderLesson,
  type RenderedLesson,
  checkpointExerciseLesson,
  renderCheckpointExercises,
} from "@/lib/content/render"
import type { Exercise } from "@/lib/content/schema"

import { UNCONFIRMED_TEXT } from "./passages"
import { targetFiles, type Part } from "./part"
import type { Workspace } from "./workspace"

export { normalizeQuote, quoteFound } from "./passages"

export const EVIDENCE_PATH = "evidence/index.json"
/** The course hash the Check gate passed, which Publish re-verifies. */
export const CHECKED_PATH = "evidence/checked.json"

export interface ClaimEntry {
  lesson: string
  claim: string
  source: string
  locator: string
  verdict: "confirmed" | "labelled-uncertain" | "removed"
}

export type SolveEntry =
  | {
      exercise: string
      options: {
        option: string
        verdict: "defensible" | "indefensible"
        note?: string
      }[]
    }
  | { exercise: string; answer: string }

export interface ReviewEntry {
  area: "consistency" | "policy" | "copyright"
  issue: string
  resolution?: string
  /** Not resolved by the build; published as a note (FR-017). */
  open?: true
}

/** Evidence by the hash of what it covers. Only passing evidence is kept. */
export interface EvidenceIndex {
  /** `lesson/source` → the lesson's claims about that source. */
  claims: Record<string, { hash: string; entries: ClaimEntry[] }>
  solve: Record<string, { hash: string; entry: SolveEntry }>
  review: { hash: string; findings: ReviewEntry[] } | null
  display: { hash: string } | null
}

export const emptyIndex = (): EvidenceIndex => ({
  claims: {},
  solve: {},
  review: null,
  display: null,
})

export function readIndex(ws: Workspace): EvidenceIndex {
  return ws.files().has(EVIDENCE_PATH)
    ? (JSON.parse(ws.read(EVIDENCE_PATH)) as EvidenceIndex)
    : emptyIndex()
}

export function writeIndex(ws: Workspace, index: EvidenceIndex): void {
  ws.write(EVIDENCE_PATH, JSON.stringify(index, null, 1))
}

const sha = (...parts: string[]) => {
  const h = createHash("sha256")
  for (const p of parts) h.update(p).update("\0")
  return h.digest("hex")
}

// ---------------------------------------------------------------------------
// What each piece of evidence covers

/** Source ids cited by `:cite[…]` in a brief, in order of first use. */
export function citedSources(brief: string): string[] {
  const out = new Set<string>()
  for (const m of brief.matchAll(/:cite\[([^\]]*)\]/g))
    for (const id of m[1].split(",")) if (id.trim()) out.add(id.trim())
  return [...out]
}

/** Whether `text` has a `:cite[…]` naming `source`. */
export const cites = (text: string, source: string) =>
  [...text.matchAll(/:cite\[([^\]]*)\]/g)].some((m) =>
    m[1].split(",").some((id) => id.trim() === source)
  )

/**
 * The passages that cite `source`: brief paragraphs and list items, and the
 * lesson YAML's Markdown fields (by line).
 */
export function passagesCiting(
  brief: string,
  yaml: string,
  source: string
): string[] {
  return [
    ...brief.split(/\n\s*\n/).filter((p) => cites(p, source)),
    ...yaml.split("\n").filter((l) => cites(l, source)),
  ].map((p) => p.trim())
}

/** Every file of the course folder except `_audit/`, with its content. */
export function courseFiles(
  ws: Workspace,
  courseId: string
): Map<string, string> {
  const base = `courses/${courseId}/`
  const out = new Map<string, string>()
  for (const path of ws.list())
    if (path.startsWith(base) && !path.startsWith(`${base}${AUDIT_DIR}/`))
      out.set(path, ws.read(path))
  return out
}

/** The hash of the exact course: every file but its audit evidence. */
export function courseHash(ws: Workspace, courseId: string): string {
  return sha(...[...courseFiles(ws, courseId)].flat())
}

const lessonFiles = (courseId: string, lessonId: string) => {
  const base = `courses/${courseId}/lessons/${lessonId}`
  return [`${base}.yaml`, `${base}.md`]
}

export interface CheckPlan {
  courseHash: string
  claims: { key: string; lesson: string; source: string; hash: string }[]
  solve: { exercise: string; lesson: string; hash: string }[]
}

/**
 * The claim checks and blind solves the course needs, each with the hash of
 * what it covers: a claim check covers its lesson's files and the source's
 * saved text; a blind solve covers what the solver sees and the answer key
 * (D19).
 */
export function checkPlan(
  ws: Workspace,
  c: LoadedCourse,
  sourceText: (sourceId: string) => string,
  /** A lesson or checkpoint build checks its target alone (v1.2 D34). */
  part: Part | null = null
): CheckPlan {
  const read = (p: string) => ws.read(p)
  const claims: CheckPlan["claims"] = []
  const lessons =
    part === null
      ? c.lessons
      : part.kind === "lesson"
        ? c.lessons.filter((l) => l.lesson.id === part.id)
        : []
  for (const { lesson, brief } of lessons) {
    const files = lessonFiles(c.id, lesson.id).map(read)
    for (const source of citedSources(`${brief}\n${files[0]}`)) {
      const entry = c.course.sources.find((s) => s.id === source)
      claims.push({
        key: `${lesson.id}/${source}`,
        lesson: lesson.id,
        source,
        hash: sha(...files, JSON.stringify(entry ?? null), sourceText(source)),
      })
    }
  }

  const solve: CheckPlan["solve"] = []
  const hashOf = (x: Exercise) =>
    sha(solverBriefs(c, x), solverQuestion(c, x), answerKey(x))
  if (part?.kind === "checkpoint") {
    const file = read(targetFiles(c.id, part)[0])
    const exercises = c.checkpoints.get(part.id) ?? []
    // A claim entry names a lesson an exercise citing the source is on
    // (D10).
    for (const source of citedSources(file)) {
      const citing =
        exercises.find((x) => cites(JSON.stringify(x), source)) ?? exercises[0]
      const entry = c.course.sources.find((s) => s.id === source)
      claims.push({
        key: `${part.id}/${source}`,
        lesson: checkpointExerciseLesson(c, part.id, citing),
        source,
        hash: sha(file, JSON.stringify(entry ?? null), sourceText(source)),
      })
    }
    for (const x of exercises)
      if (x.type !== "short")
        solve.push({
          exercise: x.id,
          lesson: checkpointExerciseLesson(c, part.id, x),
          hash: hashOf(x),
        })
  }
  for (const { lesson } of lessons)
    for (const x of lesson.exercises) {
      if (x.type === "short") continue
      solve.push({ exercise: x.id, lesson: lesson.id, hash: hashOf(x) })
    }
  return { courseHash: courseHash(ws, c.id), claims, solve }
}

// ---------------------------------------------------------------------------
// What the blind solver sees

/** Visible text of rendered HAST; math as its TeX source. */
export function hastText(root: HastRoot | ElementContent): string {
  const out: string[] = []
  const walk = (n: HastRoot | ElementContent) => {
    if (n.type === "text") out.push(n.value)
    if (n.type !== "element" && n.type !== "root") return
    if (n.type === "element") {
      const el = n as Element
      const cls = el.properties?.className
      const classes = Array.isArray(cls) ? cls.map(String) : []
      if (classes.includes("katex")) {
        const tex = findTag(el, "annotation")
        out.push(tex ? `$${textOf(tex)}$` : "")
        return
      }
      if (
        ["p", "li", "h1", "h2", "h3", "tr", "pre", "blockquote"].includes(
          el.tagName
        )
      )
        out.push("\n")
    }
    for (const child of n.children) walk(child as ElementContent)
  }
  walk(root)
  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function findTag(el: Element, tag: string): Element | null {
  for (const c of el.children) {
    if (c.type !== "element") continue
    if (c.tagName === tag) return c
    const found = findTag(c, tag)
    if (found) return found
  }
  return null
}

const textOf = (el: Element): string =>
  el.children
    .map((c) =>
      c.type === "text" ? c.value : c.type === "element" ? textOf(c) : ""
    )
    .join("")

const rendered = new WeakMap<LoadedCourse, Map<string, RenderedLesson>>()

/** `renderLesson`, memoized per loaded course. */
function render(c: LoadedCourse, lessonId: string): RenderedLesson {
  const byLesson = rendered.get(c) ?? rendered.set(c, new Map()).get(c)!
  const hit = byLesson.get(lessonId)
  if (hit) return hit
  const r = renderLesson(c, lessonId)
  byLesson.set(lessonId, r)
  return r
}

const answerKey = (x: Exercise) =>
  JSON.stringify(
    x.type === "fill"
      ? x.accepted
      : x.type === "spot"
        ? [x.faulty, x.correctFix]
        : x.type === "short"
          ? null
          : x.correct
  )

/** The tree without code's own label, whose words are no part of the text. */
function withoutCodeLabel<T extends HastRoot | ElementContent>(n: T): T {
  if (!("children" in n)) return n
  return {
    ...n,
    children: (n.children as ElementContent[])
      .filter(
        (c) =>
          !(
            c.type === "element" &&
            c.tagName === "plato-label" &&
            textOf(c) === UNCONFIRMED_TEXT
          )
      )
      .map(withoutCodeLabel),
  }
}

/** What the solver reads: visible text, spacing collapsed (D19). */
const solverText = (h: HastRoot) =>
  hastText(withoutCodeLabel(h))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +$/gm, "")

/** The rendered briefs of the lessons teaching `exercise`, as plain text. */
export function solverBriefs(c: LoadedCourse, exercise: Exercise): string {
  const lessons = c.lessons.filter(({ lesson }) =>
    lesson.concepts.some((k) => exercise.concepts.includes(k.id))
  )
  return lessons
    .map(({ lesson }) => solverText(render(c, lesson.id).brief))
    .join("\n\n---\n\n")
}

/**
 * The exercise as the learner sees it before answering: no key, no
 * explanation, no misconception links. Options keep their ids so the solver
 * can name them.
 */
export function solverQuestion(c: LoadedCourse, x: Exercise): string {
  const own = c.lessons.find(({ lesson }) =>
    lesson.exercises.some((e) => e.id === x.id)
  )
  // An in-app checkpoint's exercises are in no lesson file (v1.2 D37).
  const r = own
    ? render(c, own.lesson.id).exercises[x.id]
    : renderCheckpointExercises(
        c,
        [...c.checkpoints].find(([, list]) =>
          list.some((e) => e.id === x.id)
        )![0]
      )[x.id]
  const lines: string[] = []
  if (r.scenario) lines.push(`Scenario: ${solverText(r.scenario)}`)
  lines.push(`Question: ${solverText(r.prompt)}`)
  const list = (label: string, opts: Record<string, HastRoot> | undefined) => {
    if (!opts) return
    lines.push(label)
    for (const [id, h] of Object.entries(opts))
      lines.push(`- ${id}: ${solverText(h)}`)
  }
  if (x.type === "spot") {
    list("Sentences (which one is faulty?):", r.sentences)
    list("Fixes (which one corrects the faulty sentence?):", r.fixes)
  } else list("Options:", r.options)
  if (x.type === "fill") lines.push("Answer with a short word or phrase.")
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// Writing the audit files

/** Writes `_audit/` from the index, for the course's current content. */
export function writeAudit(
  ws: Workspace,
  c: LoadedCourse,
  plan: CheckPlan,
  index: EvidenceIndex,
  /** A part's audit has its own folder (v1.2 D10). */
  dir = `courses/${c.id}/${AUDIT_DIR}`
): void {
  const claims = plan.claims.flatMap((p) => index.claims[p.key]?.entries ?? [])
  const exercises = plan.solve.flatMap((p) =>
    index.solve[p.exercise] ? [index.solve[p.exercise].entry] : []
  )
  ws.write(`${dir}/${AUDIT_FILES.claims}`, stringify({ claims }))
  ws.write(`${dir}/${AUDIT_FILES.blindSolve}`, stringify({ exercises }))
  ws.write(
    `${dir}/${AUDIT_FILES.review}`,
    stringify({ findings: index.review?.findings ?? [] })
  )
}

/** Loads the draft course from the workspace. */
export function loadDraft(ws: Workspace, courseId: string): LoadedCourse {
  return loadCourseDir(join(ws.root, "courses", courseId), null, ws.root)
}
