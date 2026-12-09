// Stage gates (spec FR-017). Code decides whether a stage passed; the model
// only produces the work. Each problem names the workspace files a fix may
// change, so a retry changes only what failed (scoped fixes).

import { join } from "node:path"

import type { z } from "zod"

import {
  ContentError,
  loadCourseDir,
  parseContentFile,
} from "@/lib/content/load"
import {
  Course,
  Lesson,
  type Policy,
  CheckpointFile,
} from "@/lib/content/schema"
import {
  exerciseInlineFields,
  lessonInlineFields,
  validateCourse,
  type Finding,
} from "@/lib/content/validate"

import { AMOUNT_RULE, unescapedAmounts } from "./amounts"
import type { KeptSource, KeyQuestionsOut, ScopeOut } from "./outputs"
import type { Workspace } from "./workspace"

export interface Problem {
  message: string
  /** Workspace paths a fix may change; empty when no file can fix it. */
  files: string[]
  /** No attempt can repair it, so the build ends at once (v1.2 D36). */
  final?: boolean
  /**
   * What the problem is about, stable across attempts, such as
   * `exercise e-x`. The same subject failing again after a fix means fixing
   * does not work: the fix replaces it instead (issue #62).
   */
  subject?: string
  /** How to replace the subject when fixing it did not work. */
  replace?: string
}

/**
 * Splits problems into those whose subject an earlier attempt already
 * tried to fix (issue #62: unsolvable by fixing, so replaced) and the rest.
 */
export function stuckProblems(
  problems: readonly Problem[],
  earlier: readonly Problem[]
): { stuck: Problem[]; rest: Problem[] } {
  const tried = new Set(earlier.map((x) => x.subject).filter(Boolean))
  const stuck = problems.filter(
    (x) => x.replace && x.subject && tried.has(x.subject)
  )
  return { stuck, rest: problems.filter((x) => !stuck.includes(x)) }
}

/** The replacement for a validator finding that a fix did not clear. */
const REPLACE_FIELD =
  "Rewrite this field from scratch so it follows the course format."

/** The one-line reason a gate failed, shown if it was the last attempt. */
export function reasonOf(problems: readonly Problem[]): string {
  const first = problems[0]?.message ?? "The check failed"
  const line = first.replace(/\s+/g, " ").trim()
  const more = problems.length - 1
  const clipped = line.length > 160 ? `${line.slice(0, 157)}…` : line
  return more > 0
    ? `${clipped} (and ${more} more ${more === 1 ? "problem" : "problems"})`
    : clipped
}

/** The default time budget when the learner gives none (v1 plan). */
export const DEFAULT_BUDGET_MINUTES = 300
/** How far the outline may run over the time budget. */
const BUDGET_SLACK = 1.1

const NEEDS_NOTE: readonly Policy[] = [
  "health-legal-financial-safety",
  "skill",
  "little-research",
]

// ---------------------------------------------------------------------------
// Key questions

const NOT_SELF_CONTAINED =
  /\b(the above|the following|mentioned|this (course|topic|lesson|request)|you said)\b/i
const NOT_ANSWERABLE = /\b(should i|what do you think|your opinion)\b/i

/** 3–5 specific, self-contained, answerable questions; known policies. */
export function keyQuestionsGate(out: KeyQuestionsOut): Problem[] {
  const p: Problem[] = []
  const qs = out.questions
  if (qs.length < 3 || qs.length > 5)
    p.push({
      message: `There are ${qs.length} key questions; 3–5 are needed`,
      files: [],
    })
  const seen = new Set<string>()
  qs.forEach((q, i) => {
    const n = `Key question ${i + 1}`
    const words = q.trim().split(/\s+/).length
    if (!q.trim().endsWith("?"))
      p.push({ message: `${n} is not a question`, files: [] })
    if (words < 5)
      p.push({ message: `${n} is too vague to answer specifically`, files: [] })
    if (words > 30)
      p.push({
        message: `${n} is too long to be one specific question`,
        files: [],
      })
    if (NOT_SELF_CONTAINED.test(q))
      p.push({ message: `${n} depends on context outside itself`, files: [] })
    if (NOT_ANSWERABLE.test(q))
      p.push({
        message: `${n} asks for an opinion, not something a course can answer`,
        files: [],
      })
    const key = q.toLowerCase().replace(/\W+/g, " ").trim()
    if (seen.has(key))
      p.push({ message: `${n} repeats another question`, files: [] })
    seen.add(key)
  })
  if (out.policies.includes("broad") && out.policies.includes("narrow"))
    p.push({ message: "A topic cannot be both broad and narrow", files: [] })
  return p
}

// ---------------------------------------------------------------------------
// Scope

/**
 * Fits the time budget, covers every key question, assigns each concept to
 * one lesson, and documents exclusions and the policy note.
 */
export function scopeGate(s: ScopeOut, kq: KeyQuestionsOut): Problem[] {
  const p: Problem[] = []
  const add = (message: string) => p.push({ message, files: [] })
  const lessons = s.modules.flatMap((m) => m.lessons)
  if (!s.modules.length || !lessons.length) add("The outline has no lessons")
  s.modules.forEach((m) => {
    if (!m.lessons.length) add(`Module ${m.id} has no lessons`)
  })
  if (s.kind === "mini" && (s.modules.length !== 1 || lessons.length > 2))
    add("A mini-course has one module and one or two lessons")
  if (kq.policies.includes("narrow") && s.kind !== "mini")
    add("A narrow topic uses the mini-course format")

  const ids = new Map<string, number>()
  const count = (id: string) => ids.set(id, (ids.get(id) ?? 0) + 1)
  s.modules.forEach((m) => count(m.id))
  for (const l of lessons) {
    count(l.id)
    if (l.concepts.length < 3 || l.concepts.length > 6)
      add(
        `Lesson ${l.id} has ${l.concepts.length} concepts; each lesson needs 3–6`
      )
    if (!l.keyQuestions.length) add(`Lesson ${l.id} advances no key question`)
    for (const k of l.concepts) count(k.id)
  }
  for (const [id, n] of ids)
    if (n > 1)
      add(
        `${id} is used ${n} times; each concept belongs to one lesson and every id is unique`
      )

  const qids = kq.questions.map((_, i) => `q${i + 1}`)
  for (const q of qids)
    if (!lessons.some((l) => l.keyQuestions.includes(q as never)))
      add(`No lesson covers key question ${q}`)
  for (const l of lessons)
    for (const q of l.keyQuestions)
      if (!qids.includes(q))
        add(`Lesson ${l.id} names ${q}, which is not a key question`)

  const budget = kq.timeBudgetMinutes ?? DEFAULT_BUDGET_MINUTES
  const total = lessons.reduce((n, l) => n + l.minutes, 0)
  if (total > budget * BUDGET_SLACK)
    add(
      `The outline takes about ${Math.round(total)} minutes, over the ${budget}-minute budget`
    )
  if (kq.policies.some((x) => NEEDS_NOTE.includes(x)) && !s.policyNote)
    add("The topic policy needs a policy note for the syllabus")
  return p
}

// ---------------------------------------------------------------------------
// Research

/**
 * Enough loaded sources with verified notes, at least one per key question,
 * recent ones for a fast-moving topic, and two positions when contested.
 * Learner-named sources are fetched first and kept when they load and
 * support notes; code does that before the gate.
 */
export function researchGate(
  kept: readonly KeptSource[],
  kq: KeyQuestionsOut,
  scope: ScopeOut,
  year: number
): Problem[] {
  const p: Problem[] = []
  const add = (message: string) => p.push({ message, files: [] })
  const min = scope.kind === "mini" ? 1 : 2
  if (kept.length < min)
    add(
      `Only ${kept.length} ${kept.length === 1 ? "source" : "sources"} loaded and supported the notes; at least ${min} are needed`
    )
  kq.questions.forEach((_, i) => {
    const q = `q${i + 1}`
    if (!kept.some((s) => s.keyQuestions.includes(q)))
      add(`No usable source addresses key question ${q}`)
  })
  if (kq.policies.includes("contested")) {
    const positions = new Set(
      kept.map((s) => s.position?.trim().toLowerCase()).filter(Boolean)
    )
    if (positions.size < 2)
      add("A contested topic needs sources from at least two positions")
  }
  if (
    kq.policies.includes("fast-moving") &&
    !kept.some((s) => Number(s.date.slice(0, 4)) >= year - 2)
  )
    add("A fast-moving topic needs at least one source from the last two years")
  return p
}

// ---------------------------------------------------------------------------
// Write

export interface WriteExpectations {
  courseId: string
  requestId: string
  kq: KeyQuestionsOut
  scope: ScopeOut
  sources: readonly KeptSource[]
}

/** Workspace files a validator finding points at. */
export function filesOfFinding(f: Finding, courseId: string): string[] {
  if (f.file.startsWith(`courses/${courseId}/_audit/`)) return []
  if (/\.(ya?ml|md|svg)$/.test(f.file)) return [f.file]
  return [`courses/${courseId}/course.yaml`]
}

/** `concepts[2].statement`: where in the YAML a finding is. */
const yamlPath = (path: Finding["path"]) =>
  path
    .map((k, i) => (typeof k === "number" ? `[${k}]` : i ? `.${k}` : k))
    .join("")

// The YAML path tells the fixer which field to change (issue #62).
export const findingProblem = (f: Finding, courseId: string): Problem => ({
  message: `${f.file.replace(`courses/${courseId}/`, "")}${
    f.path.length ? ` ${yamlPath(f.path)}` : ""
  }: ${f.message}`,
  files: filesOfFinding(f, courseId),
  subject: `format ${f.file} ${yamlPath(f.path)}`,
  replace: REPLACE_FIELD,
})

/** Amounts quoted in one problem, at most. */
const AMOUNTS_SHOWN = 5

/**
 * One problem per brief or Markdown field with an unescaped amount (D8).
 * Briefs are read whatever else fails, and a YAML file's fields whenever
 * that file parses, so one attempt reports every amount.
 */
export function amountProblems(ws: Workspace, courseId: string): Problem[] {
  const base = `courses/${courseId}/`
  const p: Problem[] = []
  const check = (
    file: string,
    path: Finding["path"],
    value: string,
    isBrief = false
  ) => {
    const found = unescapedAmounts(value)
    if (!found.length) return
    const where = path.length ? ` ${yamlPath(path)}` : ""
    const quoted = found
      .slice(0, AMOUNTS_SHOWN)
      .map((a) => `${isBrief ? `line ${a.line} ` : ""}"${a.text}"`)
      .join(", ")
    const more = found.length - AMOUNTS_SHOWN
    p.push({
      message: `${file.slice(base.length)}${where}: unescaped amount ${quoted}${more > 0 ? ` and ${more} more` : ""}. ${AMOUNT_RULE}`,
      files: [file],
      subject: `amount ${file} ${yamlPath(path)}`,
      replace: "Rewrite this passage with every amount written as \\$.",
    })
  }
  /** The parsed file, or null: the validator reports why it does not parse. */
  const parsed = <S extends z.ZodType>(
    schema: S,
    file: string
  ): z.infer<S> | null => {
    try {
      return parseContentFile(schema, ws.root, join(ws.root, file), "yaml")
    } catch (error) {
      if (error instanceof ContentError) return null
      throw error
    }
  }

  for (const file of ws.list()) {
    if (!file.startsWith(base)) continue
    const name = file.slice(base.length)
    if (/^lessons\/[^/]+\.md$/.test(name)) check(file, [], ws.read(file), true)
    else if (/^lessons\/[^/]+\.yaml$/.test(name)) {
      const lesson = parsed(Lesson, file)
      if (lesson)
        for (const f of lessonInlineFields(lesson, file))
          check(file, f.path, f.value)
    } else if (/^checkpoints\/[^/]+\.yaml$/.test(name)) {
      const checkpoint = parsed(CheckpointFile, file)
      checkpoint?.exercises.forEach((e, i) => {
        for (const f of exerciseInlineFields(e, file, ["exercises", i]))
          check(file, f.path, f.value)
      })
    } else if (name === "course.yaml") {
      const c = parsed(Course, file)
      if (c) check(file, ["outOfScope"], c.outOfScope)
      if (c?.policyNote) check(file, ["policyNote"], c.policyNote)
    }
  }
  return p
}

/** The draft passes structural validation and follows the agreed scope. */
export function writeGate(ws: Workspace, x: WriteExpectations): Problem[] {
  const base = `courses/${x.courseId}`
  const v = validateCourse(x.courseId, { root: ws.root })
  const errors = v.findings.filter((f) => f.level === "error")
  const p = amountProblems(ws, x.courseId)
  if (errors.length)
    return [...errors.map((f) => findingProblem(f, x.courseId)), ...p]

  const courseFile = `${base}/course.yaml`
  const c = parseContentFile(Course, ws.root, join(ws.root, courseFile), "yaml")
  const onCourse = (message: string) => p.push({ message, files: [courseFile] })
  if (c.requestId !== x.requestId)
    onCourse("course.yaml does not record the request id")
  if (c.kind !== x.scope.kind)
    onCourse(`The course is ${c.kind}, but the scope is ${x.scope.kind}`)
  const texts = c.keyQuestions.map((q) => q.text.trim())
  if (
    texts.length !== x.kq.questions.length ||
    texts.some((t, i) => t !== x.kq.questions[i].trim())
  )
    onCourse(
      "The key questions differ from the ones the Key questions stage agreed"
    )
  const policies = [...c.policies].sort().join(",")
  if (policies !== [...x.kq.policies].sort().join(","))
    onCourse(
      "The topic policies differ from the ones the Key questions stage found"
    )

  const planned = x.scope.modules
    .map((m) => `${m.id}:${m.lessons.map((l) => l.id).join(",")}`)
    .join(" ")
  const actual = c.modules
    .map((m) => `${m.id}:${m.lessons.join(",")}`)
    .join(" ")
  if (planned !== actual)
    onCourse("The modules and lessons differ from the scope")

  const kept = new Map(x.sources.map((s) => [s.id, s]))
  for (const s of c.sources) {
    const k = kept.get(s.id)
    if (!k) onCourse(`Source ${s.id} was not kept by the Research stage`)
    else if (s.url !== k.url)
      onCourse(`Source ${s.id} has a different URL from the researched one`)
  }

  if (planned === actual) {
    const loaded = loadCourseDir(join(ws.root, base), null, ws.root)
    for (const l of x.scope.modules.flatMap((m) => m.lessons)) {
      const taught = new Set(
        loaded.lessonsById.get(l.id)?.lesson.concepts.map((k) => k.id)
      )
      const missing = l.concepts.filter((k) => !taught.has(k.id))
      if (missing.length)
        p.push({
          message: `Lesson ${l.id} does not teach ${missing.map((k) => k.id).join(", ")} from the scope`,
          files: [`${base}/lessons/${l.id}.yaml`],
        })
    }
  }
  return p
}

/** URLs the learner named in the request. */
export function learnerUrls(request: string): string[] {
  return [
    ...new Set(
      [...request.matchAll(/https?:\/\/[^\s<>"')\]]+/g)].map((m) =>
        m[0].replace(/[.,;:!?]+$/, "")
      )
    ),
  ]
}

/** URLs equal up to case and a trailing slash. */
export const sameUrl = (a: string, b: string) =>
  a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase()

/** Every learner-named source is proposed, or declined with a reason. */
export function learnerSourcesGate(
  named: readonly string[],
  proposed: { sources: { url: string }[]; declined: { url: string }[] }
): Problem[] {
  return named
    .filter(
      (u) =>
        !proposed.sources.some((s) => sameUrl(s.url, u)) &&
        !proposed.declined.some((d) => sameUrl(d.url, u))
    )
    .map((u) => ({
      message: `The learner named ${u}, but research neither used nor declined it`,
      files: [],
    }))
}
