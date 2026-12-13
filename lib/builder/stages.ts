// The six stages (spec FR-017). One call runs one attempt of the current
// stage from the top: committed steps replay, so code takes the same path
// after a restart. Each attempt ends with its gate, recorded as a step. A
// failed attempt saves its problems, and the next attempt fixes only those
// (FR-018).

import { createHash } from "node:crypto"
import { join } from "node:path"

import { parse, stringify } from "yaml"
import type { z } from "zod"

import { cleanSourceUrl } from "@/lib/chatgpt/responses"
import { withIdSuffix } from "@/lib/content/ids"
import { normalizeAnswer } from "@/lib/content/normalize"
import type { Exercise } from "@/lib/content/schema"
import { pauseReasonOf } from "@/lib/chatgpt/connection"
import { CORRECTIONS_PATH, readCorrections } from "@/lib/content/corrections"
import { validateCourse } from "@/lib/content/validate"

import {
  CHECKED_PATH,
  checkPlan,
  loadDraft,
  passagesCiting,
  quoteFound,
  readIndex,
  solverBriefs,
  solverQuestion,
  writeAudit,
  writeIndex,
  courseHash,
  type CheckPlan,
  type ClaimEntry,
  type ReviewEntry,
  type SolveEntry,
} from "./evidence"
import {
  findingProblem,
  stuckProblems,
  keyQuestionsGate,
  learnerSourcesGate,
  learnerUrls,
  researchGate,
  sameUrl,
  scopeGate,
  writeGate,
  DEFAULT_BUDGET_MINUTES,
  type Problem,
} from "./gates"
import {
  codeStep,
  jsonTask,
  MalformedOutput,
  toolLoop,
  type TaskContext,
} from "./model"
import {
  ClaimsOut,
  KeyQuestionsOut,
  NotesOut,
  PartReviewCorrectionsOut,
  PartReviewOut,
  ReviewOut,
  ScopeOut,
  SolveOut,
  SourcesOut,
  type KeptSource,
} from "./outputs"
import * as P from "./prompts"
import { MAX_GATE_ATTEMPTS, type BuildStage, type TargetKind } from "./types"
import {
  labelUncertain,
  labelUncertainYaml,
  markUnresolved,
} from "./unresolved"
import {
  draftOutlineProblems,
  keyQuestionText,
  plainKeyQuestions,
  plainScope,
  plainSources,
  scopeIds,
  sourceText,
  writeOutline,
} from "./outline"
import {
  idsInUse,
  ownProblem,
  partChecks,
  partGate,
  partWritable,
  SEEDED_PATH,
  targetAudit,
  targetFiles,
  type Part,
} from "./part"
import { unescapePlainText } from "./plain"
import {
  HELD_PATH,
  holdPassages,
  htmlToText,
  lessonPassages,
  PASSAGES_DIR,
  PASSAGES_PATH,
  passagesFile,
  recordPassages,
  readPassages,
} from "./passages"
import { WebError, type FetchedPage } from "./web"
import type { Workspace } from "./workspace"

/** Desktop and phone display checks of a draft (T009 binds the browser). */
export type DisplayCheck = (
  root: string,
  courseId: string,
  signal?: AbortSignal
) => Promise<{ failures: { lesson: string | null; message: string }[] }>

/**
 * Makes the checked course openable (in-app) or hands it to the v1 release
 * workflow (operator). Must be idempotent: an interrupted publish repeats.
 * The builder applies *Done* only after it returns, so the caller must
 * serialize the commit with cancellation (plan: In-app publication; T007).
 */
export type Publisher = (course: {
  courseId: string
  requestId: string
  /** The content root holding `courses/<courseId>/`. */
  root: string
  hash: string
  /** For a lesson or checkpoint build: the part to add (v1.2 D36). */
  target?: Part
}) => Promise<{ courseId: string }>

export interface StageContext extends TaskContext {
  ws: Workspace
  /** What this build publishes (v1.2 D13). */
  kind: TargetKind
  /** The part a lesson or checkpoint build adds; null otherwise. */
  target: Part | null
  buildId: string
  /** Copies the course and its source store in (v1.2 D32). */
  seed?: (workspace: Workspace) => void
  request: { id: string; text: string }
  /** The current stage attempt, from 1. */
  attempt: number
  /** Milliseconds since the epoch. */
  now: () => number
  fetchPage: (url: string, signal?: AbortSignal) => Promise<FetchedPage>
  displayCheck: DisplayCheck | null
  /**
   * Whether corrections are written (v1.5 D18): the review asks for them and
   * Check keeps the backed ones. Off on `main` until a correction shows in
   * the app (T004); a test turns it on.
   */
  corrections: boolean
  publish: Publisher
  /** Course ids in use in every catalog root. */
  takenIds: () => ReadonlySet<string>
}

export type StageOutcome =
  | { type: "passed"; result: unknown; courseId?: string }
  | { type: "failed"; problems: Problem[] }
  | { type: "declined"; reason: string }

/** Proposed sources the builder fetches, at most. */
export const MAX_SOURCES = 10
/** The most page text a notes or claims task sees. */
const PAGE_CHARS = 60_000
/** Model turns for writing a course, and for one fix. */
const WRITE_TURNS = 40
const FIX_TURNS = 20
/** Fixes within one Check attempt for a draft that fails the format. */
const DRAFT_REPAIRS = 2

// ---------------------------------------------------------------------------
// Workspace records

const STAGE_FILES = {
  keyQuestions: "stages/key-questions.json",
  scope: "stages/scope.json",
  sources: "stages/sources.json",
  course: "stages/course.json",
} as const

const PASSAGE_PATHS = [PASSAGES_DIR, PASSAGES_PATH, HELD_PATH]

/**
 * Stages a start-over can begin at (FR-010), with the workspace paths each
 * one writes. Those are cleared so the stage starts clean; earlier stages'
 * files are kept. Key questions has nothing before it, and Publish cannot
 * fix what it fails on (the checked course, the id Scope chose).
 */
export const RESUMABLE: Partial<Record<BuildStage, readonly string[]>> = {
  // Stored passages quote the sources and drafts these stages replace.
  scope: [STAGE_FILES.scope, STAGE_FILES.course, ...PASSAGE_PATHS],
  research: ["sources", STAGE_FILES.sources, ...PASSAGE_PATHS],
  write: ["courses", ...PASSAGE_PATHS],
  // Check fixes the draft in place and keeps evidence by content, so the
  // latest draft carries over and only changed lessons are checked again.
  check: [],
}

const readJson = <T>(ws: Workspace, path: string): T =>
  JSON.parse(ws.read(path)) as T
const writeJson = (ws: Workspace, path: string, v: unknown) =>
  ws.write(path, JSON.stringify(v, null, 1))

const gateFile = (stage: BuildStage, attempt: number) =>
  `gates/${stage}-${attempt}.json`

/** The problems the previous attempt of `stage` failed with. */
function previousProblems(ctx: StageContext, stage: BuildStage): Problem[] {
  if (ctx.attempt < 2) return []
  const path = gateFile(stage, ctx.attempt - 1)
  return ctx.ws.files().has(path) ? readJson<Problem[]>(ctx.ws, path) : []
}

/** Runs a gate as a step, records its problems, and runs `onPass` if none. */
async function gate(
  ctx: StageContext,
  stage: BuildStage,
  label: string,
  check: () => Problem[] | Promise<Problem[]>,
  onPass: () => void = () => {}
): Promise<Problem[]> {
  return codeStep(
    ctx,
    `check ${label}`,
    (p: Problem[]) =>
      p.length
        ? `The ${label} check found ${p.length} ${p.length === 1 ? "problem" : "problems"}`
        : `Passed the ${label} check`,
    async () => {
      const problems = await check()
      writeJson(ctx.ws, gateFile(stage, ctx.attempt), problems)
      if (!problems.length) onPass()
      return problems
    }
  )
}

/**
 * A malformed answer as a problem, rethrowing anything else. Recorded as the
 * attempt's problems so the retry hears about it; a replay throws the same
 * `MalformedOutput` from the committed step, so the record is stable.
 */
function malformed(
  ctx: StageContext,
  stage: BuildStage,
  e: unknown
): Problem[] {
  if (!(e instanceof MalformedOutput)) throw e
  const problems = [{ message: e.message, files: [] }]
  writeJson(ctx.ws, gateFile(stage, ctx.attempt), problems)
  return problems
}

/** A malformed answer inside a stage that keeps going: no record yet. */
function malformedHere(e: unknown): Problem[] {
  if (e instanceof MalformedOutput) return [{ message: e.message, files: [] }]
  throw e
}

const problemList = (problems: readonly Problem[]) =>
  problems.map((p) => `- ${p.message}`).join("\n")

const retryNote = (problems: readonly Problem[]) =>
  problems.length
    ? `\n\nAn earlier answer had these problems. Fix them:\n${problemList(problems)}`
    : ""

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

// ---------------------------------------------------------------------------
// Key questions

async function keyQuestions(ctx: StageContext): Promise<StageOutcome> {
  let out: KeyQuestionsOut
  try {
    ;({ value: out } = await jsonTask(ctx, {
      task: "draft key questions",
      activity: (v) =>
        v.decision === "decline"
          ? "Decided the request cannot be built as a course"
          : `Drafted ${v.questions.length} key questions`,
      instructions: P.KEY_QUESTIONS,
      input: `The learner's request:\n${P.untrusted("request", ctx.request.text)}${retryNote(previousProblems(ctx, "key_questions"))}`,
      schema: KeyQuestionsOut,
    }))
  } catch (e) {
    return { type: "failed", problems: malformed(ctx, "key_questions", e) }
  }
  if (out.decision === "decline")
    return { type: "declined", reason: out.reason }
  const outline = ctx.kind === "outline"
  if (outline) out = plainKeyQuestions(out)
  const problems = await gate(
    ctx,
    "key_questions",
    "key questions",
    () => [...keyQuestionsGate(out), ...(outline ? keyQuestionText(out) : [])],
    () => writeJson(ctx.ws, STAGE_FILES.keyQuestions, out)
  )
  return problems.length
    ? { type: "failed", problems }
    : {
        type: "passed",
        result: { questions: out.questions, policies: out.policies },
      }
}

// ---------------------------------------------------------------------------
// Scope

async function scope(ctx: StageContext): Promise<StageOutcome> {
  const kq = readJson<KeyQuestionsOut>(ctx.ws, STAGE_FILES.keyQuestions)
  const budget = kq.timeBudgetMinutes ?? DEFAULT_BUDGET_MINUTES
  const prev = previousProblems(ctx, "scope")
  let out: ScopeOut
  try {
    ;({ value: out } = await jsonTask(ctx, {
      task: "outline the course",
      activity: (v) =>
        `Outlined ${v.modules.flatMap((m) => m.lessons).length} lessons in ${v.modules.length} ${v.modules.length === 1 ? "module" : "modules"}`,
      instructions: P.SCOPE,
      input:
        [
          `Course title: ${kq.title}`,
          `Time budget: ${budget} minutes`,
          `Topic policies: ${kq.policies.join(", ") || "none"}`,
          `Key questions:\n${kq.questions.map((q, i) => `q${i + 1}. ${q}`).join("\n")}`,
        ].join("\n\n") + retryNote(prev),
      schema: ScopeOut,
    }))
  } catch (e) {
    return { type: "failed", problems: malformed(ctx, "scope", e) }
  }
  const outline = ctx.kind === "outline"
  if (outline) out = plainScope(out)
  const problems = await gate(
    ctx,
    "scope",
    "scope",
    () => {
      const found = scopeGate(out, kq)
      return found.length || !outline
        ? found
        : draftOutlineProblems(ctx.ws, {
            requestId: ctx.request.id,
            asOf: monthOf(ctx),
            kq,
            scope: out,
          })
    },
    () => writeJson(ctx.ws, STAGE_FILES.scope, out)
  )
  if (problems.length) return { type: "failed", problems }
  const { courseId } = await codeStep(
    ctx,
    "choose course id",
    (r: { courseId: string }) => `Named the course ${r.courseId}`,
    () => {
      const courseId = withIdSuffix(out.slug, ctx.takenIds())
      writeJson(ctx.ws, STAGE_FILES.course, { courseId })
      return { courseId }
    }
  )
  return {
    type: "passed",
    result: {
      courseId,
      kind: out.kind,
      lessons: out.modules.flatMap((m) => m.lessons.map((l) => l.title)),
      outOfScope: out.outOfScope,
    },
  }
}

// ---------------------------------------------------------------------------
// Research

function sourceIds(
  urls: readonly string[],
  taken: readonly string[] = []
): string[] {
  const used = new Set<string>(taken)
  return urls.map((u) => {
    const base = `src-${
      host(u)
        .split(".")
        .slice(0, -1)
        .join("-")
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "web"
    }`
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)
    return id
  })
}

const monthOf = (ctx: StageContext) =>
  new Date(ctx.now()).toISOString().slice(0, 7)

/**
 * Writes and checks the outline the build publishes (v1.2 D26, D27), and
 * records its hash for Publish, as Check does for a course.
 */
function outlineStep(
  ctx: StageContext,
  kq: KeyQuestionsOut,
  scope: ScopeOut,
  sources: readonly KeptSource[]
): Problem[] {
  const { courseId } = readJson<{ courseId: string }>(
    ctx.ws,
    STAGE_FILES.course
  )
  const problems = writeOutline(ctx.ws, {
    courseId,
    requestId: ctx.request.id,
    asOf: monthOf(ctx),
    kq,
    scope,
    sources,
  })
  if (!problems.length)
    writeJson(ctx.ws, CHECKED_PATH, {
      courseId,
      hash: courseHash(ctx.ws, courseId),
    })
  return problems
}

async function research(ctx: StageContext): Promise<StageOutcome> {
  const kq = readJson<KeyQuestionsOut>(ctx.ws, STAGE_FILES.keyQuestions)
  const sc = readJson<ScopeOut>(ctx.ws, STAGE_FILES.scope)
  const named = learnerUrls(ctx.request.text)
  const search = ctx.model.webSearch
  let proposed: SourcesOut
  try {
    ;({ value: proposed } = await jsonTask(ctx, {
      task: "find sources",
      activity: (v) => `Proposed ${v.sources.length} sources`,
      instructions: P.SOURCES,
      input:
        [
          `Course: ${kq.title}`,
          `Topic policies: ${kq.policies.join(", ") || "none"}`,
          `Key questions:\n${kq.questions.map((q, i) => `q${i + 1}. ${q}`).join("\n")}`,
          `Lessons: ${sc.modules.flatMap((m) => m.lessons.map((l) => l.title)).join("; ")}`,
          `Sources the learner named: ${named.length ? named.join(" ") : "none"}`,
          search
            ? "Search the web for current sources."
            : "Propose sources you are confident exist at the given URL; each will be fetched and checked.",
        ].join("\n\n") + retryNote(previousProblems(ctx, "research")),
      schema: SourcesOut,
      ...(search
        ? {
            tools: [{ type: "web_search" }],
            include: ["web_search_call.action.sources"],
          }
        : {}),
    }))
  } catch (e) {
    return { type: "failed", problems: malformed(ctx, "research", e) }
  }

  const outline = ctx.kind === "outline"
  if (outline) {
    // Before any page is fetched, so a retry costs little (v1.2 D27).
    proposed = plainSources(proposed)
    const found = sourceText(proposed)
    if (found.length) {
      writeJson(ctx.ws, gateFile("research", ctx.attempt), found)
      return { type: "failed", problems: found }
    }
  }

  // Learner-named sources first (FR-017), then the rest, de-duplicated.
  // Search citations carry OpenAI's utm_source, which courses must not keep.
  const isNamed = (u: string) => named.some((n) => sameUrl(n, u))
  const clean = proposed.sources.map((s) => ({
    ...s,
    url: cleanSourceUrl(s.url),
  }))
  const ordered = [
    ...clean.filter((s) => isNamed(s.url)),
    ...clean.filter((s) => !isNamed(s.url)),
  ]
    .filter((s, i, all) => all.findIndex((t) => t.url === s.url) === i)
    .slice(0, MAX_SOURCES)
  const ids = sourceIds(
    ordered.map((s) => s.url),
    ctx.kind === "outline" ? scopeIds(sc) : []
  )

  const kept: KeptSource[] = []
  for (const [i, s] of ordered.entries()) {
    const id = ids[i]
    const textPath = `sources/${id}.txt`
    const page = await codeStep(
      ctx,
      "fetch source",
      (r: { ok: boolean; error?: string }) =>
        r.ok
          ? `Fetched ${host(s.url)}`
          : `Could not use ${host(s.url)}: ${r.error}`,
      async () => {
        try {
          const p = await ctx.fetchPage(s.url, ctx.signal)
          // Readable text first, then the cut (D15).
          const text = /html/.test(p.contentType) ? readable(p.text) : p.text
          ctx.ws.write(textPath, text.slice(0, PAGE_CHARS * 2))
          return { ok: true }
        } catch (e) {
          if (e instanceof WebError) return { ok: false, error: e.message }
          throw e
        }
      }
    )
    if (!page.ok) continue
    let notes: NotesOut
    try {
      ;({ value: notes } = await jsonTask(ctx, {
        task: "take notes",
        activity: (v) => `Took ${v.notes.length} notes from ${host(s.url)}`,
        instructions: P.NOTES,
        input: `Key questions:\n${kq.questions.map((q, j) => `q${j + 1}. ${q}`).join("\n")}\n\n${P.untrusted(s.url, ctx.ws.read(textPath).slice(0, PAGE_CHARS))}`,
        schema: NotesOut,
      }))
    } catch (e) {
      if (e instanceof MalformedOutput) continue
      throw e
    }
    // Keep only notes whose quote is on the page (plan: Shared course builder).
    const text = ctx.ws.read(textPath)
    const verified = notes.notes.filter((n) => quoteFound(n.quote, text))
    if (!verified.length) continue
    const notesPath = `sources/${id}.notes.md`
    ctx.ws.write(
      notesPath,
      `# ${s.title} (${s.url})\n\n` +
        verified
          .map((n) => `- ${n.point}\n  - ${n.locator}: "${n.quote}"`)
          .join("\n") +
        "\n"
    )
    kept.push({
      id,
      url: s.url,
      title: s.title,
      publisher: s.publisher,
      date: s.date,
      position: s.position,
      keyQuestions: s.keyQuestions,
      learnerNamed: isNamed(s.url),
      textPath,
      notesPath,
    })
  }

  const year = new Date(ctx.now()).getUTCFullYear()
  const problems = await gate(
    ctx,
    "research",
    "sources",
    () => {
      const found = [
        ...learnerSourcesGate(named, proposed),
        ...researchGate(kept, kq, sc, year),
      ]
      return found.length || !outline ? found : outlineStep(ctx, kq, sc, kept)
    },
    () => writeJson(ctx.ws, STAGE_FILES.sources, kept)
  )
  return problems.length
    ? { type: "failed", problems }
    : {
        type: "passed",
        result: {
          sources: kept.map((s) => ({
            title: s.title,
            publisher: s.publisher,
          })),
        },
      }
}

// ---------------------------------------------------------------------------
// Write

interface Plan {
  kq: KeyQuestionsOut
  scope: ScopeOut
  sources: KeptSource[]
  courseId: string
}

function readPlan(ws: Workspace): Plan {
  return {
    kq: readJson(ws, STAGE_FILES.keyQuestions),
    scope: readJson(ws, STAGE_FILES.scope),
    sources: readJson(ws, STAGE_FILES.sources),
    courseId: readJson<{ courseId: string }>(ws, STAGE_FILES.course).courseId,
  }
}

const expectations = (ctx: StageContext, p: Plan) => ({
  courseId: p.courseId,
  requestId: ctx.request.id,
  kq: p.kq,
  scope: p.scope,
  sources: p.sources,
})

/** `htmlToText`, where a page it cannot take is a source that cannot be used. */
function readable(html: string): string {
  try {
    return htmlToText(html)
  } catch {
    throw new WebError("The page could not be read")
  }
}

const courseDir = (courseId: string) => `courses/${courseId}/`

const PASSAGES_PATH_PATTERN = /^passages\/[a-z0-9]+(-[a-z0-9]+)*\.yaml$/

/** Kept sources' saved text; empty for any other id. */
function sourceReader(ctx: StageContext, p: Plan) {
  const sources = new Map(p.sources.map((s) => [s.id, s]))
  return (sid: string) => {
    const s = sources.get(sid)
    return s && ctx.ws.files().has(s.textPath) ? ctx.ws.read(s.textPath) : ""
  }
}

/** The format gate, after code's one fix to plain-text amounts (D22). */
async function draftGate(
  ctx: StageContext,
  p: Plan,
  stage: "write" | "check",
  label: string
): Promise<Problem[]> {
  await codeStep(
    ctx,
    "unescape plain text",
    (n: number) =>
      n
        ? `Removed ${n} backslashes before dollars in plain-text fields`
        : "Checked plain-text fields for escaped dollars",
    () => unescapePlainText(ctx.ws, p.courseId)
  )
  return gate(ctx, stage, label, () =>
    ctx.target
      ? partGate(
          ctx.ws,
          p.courseId,
          ctx.target,
          new Date(ctx.now()).toISOString()
        )
      : writeGate(ctx.ws, expectations(ctx, p))
  )
}

/** Takes in the passages of a draft that passed the format gate (D14, D16). */
const passagesStep = async (ctx: StageContext, p: Plan, start: boolean) => {
  // A checkpoint build records none, and a lesson build only its lesson's
  // (v1.2 D34).
  if (ctx.target?.kind === "checkpoint") return
  await codeStep(
    ctx,
    "record passages",
    (r: { recorded: number; labelled: number }) =>
      `Recorded ${r.recorded} passages; ${r.labelled} cited blocks have none`,
    () =>
      recordPassages(ctx.ws, p.courseId, sourceReader(ctx, p), {
        start,
        only: ctx.target?.id,
      })
  )
}

/** The lessons whose files a fix may change. */
const lessonsOf = (files: readonly string[]) => [
  ...new Set(
    files.flatMap((f) => /\/lessons\/([^/]+)\.(?:md|yaml)$/.exec(f)?.[1] ?? [])
  ),
]

/** Paths a course folder may hold; the validator rejects anything else. */
const COURSE_PATH =
  /^(course\.yaml|lessons\/[a-z0-9]+(-[a-z0-9]+)*\.(yaml|md)|assets\/[A-Za-z0-9_][A-Za-z0-9._-]*\.svg)$/

/**
 * Write tools: only course files and passage lists, never audit evidence or
 * stray files, which no fix could remove. A fix may change only `files`.
 */
function courseTools(ctx: StageContext, courseId: string, files?: string[]) {
  const base = courseDir(courseId)
  return {
    workspace: ctx.ws,
    allowed: ["workspace_list", "workspace_read", "workspace_write"] as const,
    writable: (path: string) =>
      files
        ? files.includes(path)
        : PASSAGES_PATH_PATTERN.test(path) ||
          (path.startsWith(base) && COURSE_PATH.test(path.slice(base.length))),
  }
}

function planBrief(ctx: StageContext, p: Plan): string {
  const asOf = new Date(ctx.now()).toISOString().slice(0, 7)
  return [
    `Course folder: ${courseDir(p.courseId)}`,
    `Course id: ${p.courseId}`,
    `requestId: ${ctx.request.id}`,
    `asOf: "${asOf}"`,
    `title: ${p.kq.title}`,
    `Policies: [${p.kq.policies.join(", ")}]`,
    `Key questions:\n${p.kq.questions.map((q, i) => `q${i + 1}: ${q}`).join("\n")}`,
    `Scope (follow it exactly):\n${JSON.stringify(p.scope, null, 1)}`,
    `Sources (use these ids and URLs; read the notes files before writing):\n${stringify(
      p.sources.map((s) => ({
        id: s.id,
        url: s.url,
        title: s.title,
        publisher: s.publisher,
        date: s.date,
        position: s.position,
        notes: s.notesPath,
      }))
    )}`,
  ].join("\n\n")
}

/**
 * A scoped fix: the model sees the problems that name files and may change
 * only those files.
 */
/**
 * Problems from attempts before the previous one, so a fix sees what was
 * already fixed and does not undo it (issue #62: a fix flipped an answer
 * key back and forth across attempts).
 */
function earlierProblems(ctx: StageContext, stage: BuildStage): Problem[] {
  const out: Problem[] = []
  for (let a = 1; a < ctx.attempt - 1; a++) {
    const path = gateFile(stage, a)
    if (ctx.ws.files().has(path)) out.push(...readJson<Problem[]>(ctx.ws, path))
  }
  return out
}

async function fix(
  ctx: StageContext,
  stage: BuildStage,
  p: Plan,
  problems: Problem[],
  /** Problems a fix in this attempt already tried, such as a repair. */
  triedNow: readonly Problem[] = []
): Promise<void> {
  const fixable = problems.filter((x) => x.files.length)
  const allowed = [...new Set(fixable.flatMap((x) => x.files))]
  const earlier = earlierProblems(ctx, stage)
  const { stuck, rest } = stuckProblems(fixable, [...earlier, ...triedNow])
  const lessons = lessonsOf(allowed)
  const part = ctx.target
  if (part?.kind !== "checkpoint")
    await codeStep(
      ctx,
      "keep listed passages",
      (n: number) => `Kept ${n} listed passages`,
      () =>
        holdPassages(ctx.ws, p.courseId, sourceReader(ctx, p), {
          start: stage === "write",
          only: part?.id,
        })
    )
  await toolLoop(ctx, {
    task: "fix the course",
    instructions: part ? P.FIX_PART : P.FIX,
    input: [
      part ? partBrief(ctx, p, part) : planBrief(ctx, p),
      ...(earlier.length
        ? [
            `Problems earlier attempts worked on (keep those changes; the current problems below come first):\n${problemList(earlier)}`,
          ]
        : []),
      ...(stuck.length
        ? [
            `These came back after an earlier fix, so fixing does not work. Replace instead:\n${stuck.map((x) => `- ${x.message}\n  Replace: ${x.replace}`).join("\n")}`,
          ]
        : []),
      ...(rest.length ? [`Problems:\n${problemList(rest)}`] : []),
      // The files and their passages inline, so none is read again (D18).
      ...allowed
        .filter((f) => ctx.ws.files().has(f))
        .map((f) => `${f}:\n${P.untrusted(f, ctx.ws.read(f))}`),
      ...lessons.map(
        (l) =>
          `Passages recorded for ${l}:\n${P.untrusted(passagesFile(l), JSON.stringify(lessonPassages(ctx.ws, p.courseId, l)))}`
      ),
      `You may change only: ${allowed.join(", ")}`,
      ...(lessons.length
        ? [`Record new passages in: ${lessons.map(passagesFile).join(", ")}`]
        : []),
    ].join("\n\n"),
    tools: part
      ? {
          ...courseTools(ctx, p.courseId),
          // And a lesson's new figures, which the gate may have dropped
          // (D33).
          writable: (path: string) =>
            allowed.includes(path) ||
            lessons.map(passagesFile).includes(path) ||
            (path.includes("/assets/") &&
              partWritable(ctx.ws, p.courseId, part, path)),
          readable: partReadable(ctx, p, part),
        }
      : courseTools(ctx, p.courseId, [
          ...allowed,
          ...lessons.map(passagesFile),
        ]),
    maxTurns: FIX_TURNS,
  })
}

/**
 * The first step of a part build (v1.2 D32): copies the course and its store
 * in, and checks the copy before any usage is spent (D36).
 */
async function copyCourse(ctx: StageContext): Promise<Problem[]> {
  return codeStep(
    ctx,
    "copy the course",
    (p: Problem[]) =>
      p.length
        ? `The published course fails its checks: ${p[0].message}`
        : "Copied the published course",
    () => {
      if (!ctx.ws.files().has(SEEDED_PATH)) {
        if (!ctx.seed) throw new Error("A part build needs a course to copy")
        ctx.seed(ctx.ws)
        const { courseId } = readJson<{ courseId: string }>(
          ctx.ws,
          STAGE_FILES.course
        )
        const base = courseDir(courseId)
        writeJson(
          ctx.ws,
          SEEDED_PATH,
          ctx.ws.list().filter((f) => f.startsWith(base))
        )
      }
      const { courseId } = readJson<{ courseId: string }>(
        ctx.ws,
        STAGE_FILES.course
      )
      // A retry has the target in the copy already; it is checked as a draft.
      if (ctx.attempt > 1) return []
      return validateCourse(courseId, { root: ctx.ws.root, publish: true })
        .findings.filter((f) => f.level === "error")
        .map((f) => ({
          ...findingProblem(f, courseId),
          files: [],
          final: true,
        }))
        .map((x) => ({ ...x, message: `Published course: ${x.message}` }))
    }
  )
}

/** The outline entries a part is about: its lesson, or its module's. */
function partOutline(ctx: StageContext, courseId: string, part: Part) {
  const course = parse(ctx.ws.read(`${courseDir(courseId)}course.yaml`)) as {
    policies: string[]
    modules: { id: string; lessons: string[] }[]
    lessonOutlines: { id: string; sources: string[] }[]
  }
  const { built } = JSON.parse(
    ctx.ws.read(`${courseDir(courseId)}built.json`)
  ) as { built: { kind: string; id: string }[] }
  const mod = course.modules.find((m) =>
    part.kind === "lesson" ? m.lessons.includes(part.id) : m.id === part.id
  )!
  const isBuilt = (id: string) =>
    built.some((t) => t.kind === "lesson" && t.id === id)
  const lessons = part.kind === "lesson" ? [part.id] : mod.lessons
  const sources = new Set(
    course.lessonOutlines
      .filter((l) => lessons.includes(l.id))
      .flatMap((l) => l.sources)
  )
  // The built lessons a part reads: a lesson, the ones before it in its
  // module; a checkpoint, all of its module's (FR-005). Review reads every
  // other built lesson of the module (FR-008).
  const others = mod.lessons.filter(
    (id) => isBuilt(id) && !(part.kind === "lesson" && id === part.id)
  )
  const earlier =
    part.kind === "lesson"
      ? others.filter(
          (id) => mod.lessons.indexOf(id) < mod.lessons.indexOf(part.id)
        )
      : others
  const last = course.lessonOutlines.at(-1)!.id === part.id
  const completes =
    part.kind === "lesson" &&
    course.lessonOutlines.every((l) => l.id === part.id || isBuilt(l.id))
  return { course, sources, others, earlier, last, completes }
}

const lessonText = (ctx: StageContext, courseId: string, id: string) =>
  [
    ...[`lessons/${id}.md`, `lessons/${id}.yaml`].map((f) =>
      P.untrusted(f, ctx.ws.read(`${courseDir(courseId)}${f}`))
    ),
    ...correctionsText(ctx, courseId, id),
  ].join("\n")

/**
 * The corrections to a lesson that its course already shows, as the text a
 * later Write, fix and review is given (v1.5 FR-004, D19): the wrong passage
 * and what is right.
 */
function correctionsText(
  ctx: StageContext,
  courseId: string,
  lesson: string
): string[] {
  const dir = join(ctx.ws.root, courseDir(courseId))
  const manifest = ctx.ws.files().has(`${courseDir(courseId)}built.json`)
    ? (JSON.parse(ctx.ws.read(`${courseDir(courseId)}built.json`)) as {
        built: { kind: string; id: string }[]
      })
    : { built: [] }
  const listed = new Set(manifest.built.map((b) => `${b.kind}-${b.id}`))
  const mine = readCorrections(dir, listed).filter((c) => c.lesson === lesson)
  return mine.length
    ? [
        P.untrusted(
          `corrections to lesson ${lesson}`,
          mine.map((c) => `Wrong: ${c.passage}\nRight: ${c.right}`).join("\n\n")
        ),
      ]
    : []
}

/** The errors in other lessons this build has recorded (v1.2 D35). */
const errorsPath = (ctx: StageContext, courseId: string, part: Part) =>
  `${targetAudit(courseId, part)}/errors-${ctx.buildId}.yaml`

type LessonError = PartReviewOut["errors"][number] & {
  /** v1.5 D12: set when the review was asked for corrections. */
  right?: string
  source?: string
  exercises?: string[]
  /** Why no correction was published for it (D14). */
  reason?: string
}

const knownErrors = (
  ctx: StageContext,
  courseId: string,
  part: Part
): LessonError[] => {
  const path = errorsPath(ctx, courseId, part)
  return ctx.ws.files().has(path)
    ? (parse(ctx.ws.read(path)) as { errors: LessonError[] }).errors
    : []
}

/** What Write and a fix are given for one part (FR-005; v1.2 D33). */
function partBrief(ctx: StageContext, p: Plan, part: Part): string {
  const o = partOutline(ctx, p.courseId, part)
  const own = targetFiles(p.courseId, part)
  const sources = p.sources.filter((s) => o.sources.has(s.id))
  const contested =
    o.completes &&
    o.course.policies.includes("contested") &&
    // The validator counts the label anywhere in the course (D8).
    !ctx.ws
      .list()
      .some(
        (f) =>
          f.startsWith(courseDir(p.courseId)) &&
          /\/(lessons|checkpoints)\//.test(f) &&
          !own.includes(f) &&
          ctx.ws.read(f).includes(":contested[")
      )
  const errors = knownErrors(ctx, p.courseId, part)
  return [
    `Course folder: ${courseDir(p.courseId)}`,
    part.kind === "lesson"
      ? `Write lesson ${part.id}. Its files: ${own.join(", ")}, and passages/${part.id}.yaml`
      : `Write the checkpoint of module ${part.id}. Its file: ${own[0]}`,
    ...(part.kind === "lesson"
      ? [
          o.last
            ? "This is the course's last lesson: it needs no hook."
            : "This lesson needs a hook.",
        ]
      : []),
    ...(contested
      ? [
          "This lesson completes the course's lessons and none labels a contested point: label one here with :contested[…].",
        ]
      : []),
    `The course outline:\n${P.untrusted("course.yaml", ctx.ws.read(`${courseDir(p.courseId)}course.yaml`))}`,
    `Sources (read the notes files before writing):\n${stringify(
      sources.map((s) => ({
        id: s.id,
        url: s.url,
        title: s.title,
        notes: s.notesPath,
      }))
    )}`,
    ...o.earlier.map(
      (id) =>
        `Built lesson ${id}, which you may not change:\n${lessonText(ctx, p.courseId, id)}`
    ),
    `Ids already taken: ${idsInUse(ctx.ws, p.courseId, part).join(", ") || "none"}`,
    ...(errors.length
      ? [
          `Errors found in published lessons. Do not repeat them:\n${P.untrusted("errors", stringify(errors))}`,
        ]
      : []),
  ].join("\n\n")
}

/** A part reads its sources' notes and its own files, nothing else (D33). */
function partReadable(ctx: StageContext, p: Plan, part: Part) {
  const o = partOutline(ctx, p.courseId, part)
  const allowed = new Set([
    ...p.sources.filter((s) => o.sources.has(s.id)).map((s) => s.notesPath),
    ...targetFiles(p.courseId, part),
    ...(part.kind === "lesson" ? [`passages/${part.id}.yaml`] : []),
  ])
  return (path: string) =>
    allowed.has(path) || partWritable(ctx.ws, p.courseId, part, path)
}

async function write(ctx: StageContext): Promise<StageOutcome> {
  const part = ctx.target
  if (part) {
    const broken = await copyCourse(ctx)
    if (broken.length) return { type: "failed", problems: broken }
  }
  const p = readPlan(ctx.ws)
  const prev = previousProblems(ctx, "write")
  try {
    // Fix the named files; with nothing to point at (a malformed answer),
    // write again from the top.
    if (!prev.some((x) => x.files.length))
      await toolLoop(
        ctx,
        part
          ? {
              task:
                part.kind === "lesson"
                  ? "write the lesson"
                  : "write the checkpoint",
              instructions:
                part.kind === "lesson" ? P.WRITE_LESSON : P.WRITE_CHECKPOINT,
              input:
                partBrief(ctx, p, part) +
                retryNote(previousProblems(ctx, "write")),
              tools: {
                ...courseTools(ctx, p.courseId),
                writable: (path: string) =>
                  partWritable(ctx.ws, p.courseId, part, path),
                readable: partReadable(ctx, p, part),
              },
              maxTurns: WRITE_TURNS,
            }
          : {
              task: "write the course",
              instructions: P.WRITE,
              input: planBrief(ctx, p),
              tools: courseTools(ctx, p.courseId),
              maxTurns: WRITE_TURNS,
            }
      )
    else await fix(ctx, "write", p, prev)
  } catch (e) {
    return { type: "failed", problems: malformed(ctx, "write", e) }
  }
  const problems = await draftGate(ctx, p, "write", "draft")
  if (!problems.length) await passagesStep(ctx, p, true)
  return problems.length
    ? { type: "failed", problems }
    : { type: "passed", result: { courseId: p.courseId } }
}

// ---------------------------------------------------------------------------
// Check

const lessonFiles = (courseId: string, lessonId: string) => [
  `${courseDir(courseId)}lessons/${lessonId}.yaml`,
  `${courseDir(courseId)}lessons/${lessonId}.md`,
]

/** What the Check stage plans to (re)run: only evidence whose content changed. */
interface CheckTodo {
  plan: CheckPlan
  claims: string[]
  solve: string[]
  review: boolean
  display: boolean
}

function solveProblems(
  x: Exercise,
  out: SolveOut
): { entry: SolveEntry | null; problems: string[] } {
  if (x.type === "short") return { entry: null, problems: [] }
  if (x.type === "fill") {
    if (!out.answer)
      return { entry: null, problems: ["the solver gave no answer"] }
    const ok = x.accepted.some(
      (a) => normalizeAnswer(a) === normalizeAnswer(out.answer!)
    )
    return {
      entry: { exercise: x.id, answer: out.answer },
      problems: ok
        ? []
        : [`the solver answered "${out.answer}", which is not accepted`],
    }
  }
  const groups =
    x.type === "spot"
      ? [
          { label: "sentence", list: x.sentences, key: x.faulty },
          { label: "fix", list: x.fixes, key: x.correctFix },
        ]
      : [{ label: "option", list: x.options, key: x.correct }]
  const verdicts = new Map(out.verdicts.map((v) => [v.option, v]))
  const problems: string[] = []
  for (const g of groups) {
    const missing = g.list.filter((o) => !verdicts.has(o.id))
    if (missing.length) {
      problems.push(
        `the solver gave no verdict on ${missing.map((o) => o.id).join(", ")}`
      )
      continue
    }
    const defensible = g.list.filter(
      (o) => verdicts.get(o.id)!.verdict === "defensible"
    )
    if (defensible.length !== 1)
      problems.push(
        `${defensible.length} ${g.label}s are defensible from the brief; exactly one must be`
      )
    else if (defensible[0].id !== g.key)
      problems.push(
        `the brief supports ${defensible[0].id}, not the key ${g.key}`
      )
  }
  const entry: SolveEntry = {
    exercise: x.id,
    options: groups.flatMap((g) =>
      g.list.map((o) => {
        const v = verdicts.get(o.id)
        return {
          option: o.id,
          verdict: v?.verdict ?? "indefensible",
          ...(v?.note ? { note: v.note } : {}),
        }
      })
    ),
  }
  return { entry, problems }
}

/**
 * The editorial review of one part (v1.2 D35): its findings are about the
 * part; factual errors in other lessons are recorded at once and are no
 * problem of this build.
 */
async function reviewPart(
  ctx: StageContext,
  p: Plan,
  part: Part
): Promise<PartReviewOut> {
  const o = partOutline(ctx, p.courseId, part)
  const { value } = await jsonTask(ctx, {
    task: "review the course",
    activity: (v) =>
      `Reviewed the ${part.kind}: ${v.findings.filter((f) => !f.resolution).length} changes needed`,
    // One of the two call sites of the switch (v1.5 D18): what is asked, the
    // kept sources it may name, and the output that can say it.
    instructions: ctx.corrections ? P.REVIEW_PART_CORRECTIONS : P.REVIEW_PART,
    input: [
      `Topic policies: ${p.kq.policies.join(", ") || "none"}`,
      P.untrusted(
        "course.yaml",
        ctx.ws.read(`${courseDir(p.courseId)}course.yaml`)
      ),
      ...(ctx.corrections
        ? [
            `Kept sources:\n${p.sources.map((s) => `${s.id}: ${s.title}`).join("\n")}`,
          ]
        : []),
      `The new ${part.kind}:\n${targetFiles(p.courseId, part)
        .map((f) => P.untrusted(f, ctx.ws.read(f)))
        .join("\n")}`,
      ...o.others.map(
        (id) => `Published lesson ${id}:\n${lessonText(ctx, p.courseId, id)}`
      ),
    ].join("\n\n"),
    schema: (ctx.corrections
      ? PartReviewCorrectionsOut
      : PartReviewOut) as z.ZodType<PartReviewOut | PartReviewCorrectionsOut>,
  })
  // Only another built lesson of the module can be named: the publication
  // checks refuse a report on any other, and no fix could change it.
  const errors = value.errors.filter((e) => o.others.includes(e.lesson))
  const dropped = value.errors.length - errors.length
  if (value.errors.length)
    await codeStep(
      ctx,
      "record errors in other lessons",
      () =>
        `Recorded ${errors.length} errors in other lessons${dropped ? `; ignored ${dropped} that named none` : ""}`,
      () => {
        const all = [...knownErrors(ctx, p.courseId, part), ...errors]
        const unique = [
          ...new Map(all.map((e) => [JSON.stringify(e), e])).values(),
        ]
        if (unique.length)
          ctx.ws.write(
            errorsPath(ctx, p.courseId, part),
            stringify({ errors: unique })
          )
        return null
      }
    )
  return value
}

async function check(ctx: StageContext): Promise<StageOutcome> {
  const p = readPlan(ctx.ws)
  const id = p.courseId
  const prev = previousProblems(ctx, "check")
  // Only problems that name files can be fixed; the rest just rerun.
  const fixed = prev.some((x) => x.files.length)
  if (fixed) {
    try {
      await fix(ctx, "check", p, prev)
    } catch (e) {
      return { type: "failed", problems: malformed(ctx, "check", e) }
    }
  }
  // The draft must be valid before anything is checked: a fix may break it,
  // and a start-over carries the latest draft (FR-010). It is a step either
  // way: a repair changes the files, so a replay must not read them again.
  const part = ctx.target
  let broken = await draftGate(ctx, p, "check", fixed ? "fixed draft" : "draft")
  // A format slip is repaired here rather than costing the attempt (issue
  // #62: a policyNote fix on the last attempt ended the build).
  const repaired: Problem[] = []
  for (let repair = 1; broken.length; repair++) {
    if (
      repair > DRAFT_REPAIRS ||
      broken.some((x) => x.final) ||
      !broken.some((x) => x.files.length)
    ) {
      return { type: "failed", problems: broken }
    }
    try {
      await fix(ctx, "check", p, broken, repaired)
      repaired.push(...broken)
    } catch (e) {
      return { type: "failed", problems: malformed(ctx, "check", e) }
    }
    broken = await draftGate(ctx, p, "check", "repaired draft")
  }

  await passagesStep(ctx, p, false)
  const sources = new Map(p.sources.map((s) => [s.id, s]))
  const sourceText = sourceReader(ctx, p)

  // Decide once, as a step, what to recheck: a replay must take the same path.
  const todo = await codeStep(
    ctx,
    "plan checks",
    (t: CheckTodo) =>
      `Planned checks: ${t.claims.length} claim sets and ${t.solve.length} exercises to check, ${t.plan.claims.length - t.claims.length + t.plan.solve.length - t.solve.length} unchanged`,
    (): CheckTodo => {
      const c = loadDraft(ctx.ws, id)
      const plan = checkPlan(ctx.ws, c, sourceText, part)
      const index = readIndex(ctx.ws)
      return {
        plan,
        claims: plan.claims
          .filter((x) => index.claims[x.key]?.hash !== x.hash)
          .map((x) => x.key),
        solve: plan.solve
          .filter((x) => index.solve[x.exercise]?.hash !== x.hash)
          .map((x) => x.exercise),
        review: index.review?.hash !== plan.courseHash,
        display: index.display?.hash !== plan.courseHash,
      }
    }
  )

  const c = loadDraft(ctx.ws, id)
  let index = readIndex(ctx.ws)
  const problems: Problem[] = []
  // What the last attempt may publish unresolved instead of failing
  // (FR-017); anything else that fails keeps the build from publishing.
  const left: Leftovers = { claims: [], exercises: [], findings: null }
  let blocking = false

  // Claims: each cited source re-read from its saved text, not the notes.
  for (const key of todo.claims) {
    const item = todo.plan.claims.find((x) => x.key === key)!
    const files = part ? targetFiles(id, part) : lessonFiles(id, item.lesson)
    const brief =
      part?.kind === "checkpoint" ? "" : c.lessonsById.get(item.lesson)!.brief
    const s = sources.get(item.source)
    let out: ClaimsOut
    try {
      ;({ value: out } = await jsonTask(ctx, {
        task: "check claims",
        activity: (v) =>
          `Checked ${v.claims.length} claims in ${item.lesson} against ${s ? host(s.url) : item.source}`,
        instructions: P.CLAIMS,
        input: [
          `Passages citing ${item.source}:\n${P.untrusted("lesson", passagesCiting(brief, ctx.ws.read(files[0]), item.source).join("\n\n"))}`,
          `Source text:\n${P.untrusted(s?.url ?? item.source, sourceText(item.source).slice(0, PAGE_CHARS))}`,
        ].join("\n\n"),
        schema: ClaimsOut,
      }))
    } catch (e) {
      problems.push(...malformedHere(e).map((x) => ({ ...x, files })))
      blocking = true
      continue
    }
    const text = sourceText(item.source)
    const bad: string[] = []
    const entries: ClaimEntry[] = []
    for (const cl of out.claims) {
      if (cl.verdict === "unsupported")
        bad.push(`"${cl.claim}" is not supported by ${item.source}`)
      else if (
        cl.verdict === "confirmed" &&
        !(cl.quote && quoteFound(cl.quote, text))
      )
        bad.push(`"${cl.claim}" has no supporting text in ${item.source}`)
      else
        entries.push({
          lesson: item.lesson,
          claim: cl.claim,
          source: item.source,
          locator: cl.locator,
          verdict: cl.verdict,
        })
    }
    if (!out.claims.length)
      bad.push(`no claim citing ${item.source} could be checked`)
    if (bad.length) {
      const unconfirmed = out.claims
        .filter((cl) => !entries.some((e) => e.claim === cl.claim))
        .map((cl) => cl.claim)
      left.claims.push({
        key,
        lesson: item.lesson,
        source: item.source,
        entries,
        unconfirmed: unconfirmed.length
          ? unconfirmed
          : [`The passages citing ${item.source}`],
      })
      // A checkpoint's claims are in its exercises, not in the lesson the
      // audit entry names (v1.2 D34).
      const checkpoint = part?.kind === "checkpoint" ? part : null
      const where = checkpoint ? `checkpoint ${checkpoint.id}` : item.lesson
      problems.push(
        ...bad.map((m) => ({
          message: `${where}: ${m}`,
          files,
          subject: `claims ${where} ${item.source}`,
          replace: checkpoint
            ? `Change or replace the checkpoint exercises that cite ${item.source} for these claims; the lessons cannot change.`
            : `Delete the sentences in ${item.lesson} that cite ${item.source} for these claims, or cite another source that states them.`,
        }))
      )
    } else index.claims[key] = { hash: item.hash, entries }
  }

  // Blind solves: the solver sees the rendered briefs and the question, never the key.
  for (const exId of todo.solve) {
    const item = todo.plan.solve.find((x) => x.exercise === exId)!
    const x = [
      ...c.lessons.flatMap((l) => l.lesson.exercises),
      ...[...c.checkpoints.values()].flat(),
    ].find((e) => e.id === exId)!
    const teaching = c.lessons
      .filter(({ lesson }) =>
        lesson.concepts.some((k) => x.concepts.includes(k.id))
      )
      .map(({ lesson }) => lesson.id)
    // A part's fix cannot reach the lessons that teach it (v1.2 D34).
    const files = part
      ? targetFiles(id, part)
      : [
          ...new Set([
            `${courseDir(id)}lessons/${item.lesson}.yaml`,
            ...teaching.flatMap((l) => lessonFiles(id, l)),
          ]),
        ]
    let out: SolveOut
    try {
      ;({ value: out } = await jsonTask(ctx, {
        task: "blind-solve an exercise",
        activity: `Blind-solved ${exId}`,
        instructions: P.SOLVE,
        input: `Lesson text:\n${P.untrusted("brief", solverBriefs(c, x))}\n\n${solverQuestion(c, x)}`,
        schema: SolveOut,
      }))
    } catch (e) {
      problems.push(...malformedHere(e).map((m) => ({ ...m, files })))
      left.exercises.push({ id: exId, lesson: item.lesson })
      continue
    }
    const r = solveProblems(x, out)
    if (r.problems.length)
      left.exercises.push({ id: exId, lesson: item.lesson })
    if (r.problems.length)
      problems.push(
        ...r.problems.map((m) => ({
          message: `${exId}: ${m}`,
          files,
          subject: `exercise ${exId}`,
          replace: `Replace exercise ${exId} with a new one (same id, pool and concepts) on a point the brief states plainly, whose options are clearly right or wrong from the brief.`,
        }))
      )
    else if (r.entry) index.solve[exId] = { hash: item.hash, entry: r.entry }
  }

  // The editorial review covers the whole course, so any change reruns it.
  if (todo.review) {
    let out: ReviewOut | null = null
    try {
      if (part) out = await reviewPart(ctx, p, part)
      else
        ({ value: out } = await jsonTask(ctx, {
          task: "review the course",
          activity: (v) =>
            `Reviewed the course: ${v.findings.filter((f) => !f.resolution).length} changes needed`,
          instructions: P.REVIEW,
          input: [
            `Topic policies: ${p.kq.policies.join(", ") || "none"}`,
            P.untrusted(
              "course.yaml",
              ctx.ws.read(`${courseDir(id)}course.yaml`)
            ),
            ...c.lessons.map(({ lesson, brief }) =>
              P.untrusted(`lesson ${lesson.id}`, brief)
            ),
          ].join("\n\n"),
          schema: ReviewOut,
        }))
    } catch (e) {
      problems.push(...malformedHere(e))
      blocking = true
    }
    if (out) {
      const open = out.findings.filter((f) => !f.resolution)
      if (open.length)
        left.findings = out.findings.map((f) =>
          f.resolution
            ? { area: f.area, issue: f.issue, resolution: f.resolution }
            : { area: f.area, issue: f.issue, open: true as const }
        )
      for (const f of open)
        problems.push({
          message: `Review (${f.area}): ${f.issue}`,
          files: part
            ? targetFiles(id, part)
            : f.lesson && c.lessonsById.has(f.lesson)
              ? lessonFiles(id, f.lesson)
              : [`${courseDir(id)}course.yaml`],
          subject: `review ${f.area} ${f.lesson ?? "course"}`,
          replace:
            "Rewrite the passage this finding is about, or remove it if the course does not need it.",
        })
      if (!open.length)
        index.review = {
          hash: todo.plan.courseHash,
          findings: out.findings.map((f) => ({
            area: f.area,
            issue: f.issue,
            resolution: f.resolution!,
          })),
        }
    }
  }
  writeIndex(ctx.ws, index)
  const audit = part ? targetAudit(id, part) : undefined
  writeAudit(ctx.ws, c, todo.plan, index, audit)

  // The display check runs whatever else failed, so one fix sees both (D9).
  // A page-level failure names no lesson, so no fix may change a file for it
  // (D10).
  const checkDisplay = async (hash: string): Promise<Problem[]> => {
    const display = await codeStep(
      ctx,
      "check display",
      (r: { failures: unknown[] }) =>
        r.failures.length
          ? `Display check found ${r.failures.length} problems`
          : "Display check passed on desktop and phone",
      () => ctx.displayCheck!(ctx.ws.root, id, ctx.signal)
    )
    if (!display.failures.length) {
      index.display = { hash }
      writeIndex(ctx.ws, index)
    }
    return display.failures.map((f) => {
      const problem = {
        message: `Display: ${f.message}`,
        files:
          // The preview names a checkpoint's items by its module.
          part?.kind === "checkpoint" && f.lesson === `checkpoint:${part.id}`
            ? targetFiles(id, part)
            : f.lesson && c.lessonsById.has(f.lesson)
              ? lessonFiles(id, f.lesson)
              : [],
      }
      // A page-level failure names no file and reruns; another lesson's page
      // is one no attempt can repair (v1.2 D36).
      return part && f.lesson ? ownProblem(problem, id, part) : problem
    })
  }
  let displayProblems =
    todo.display && ctx.displayCheck
      ? await checkDisplay(todo.plan.courseHash)
      : []

  // The last attempt publishes what it could not fix, marked (FR-017):
  // unconfirmed claims labelled uncertain, unsolvable exercises unscored,
  // open review findings kept as notes. A format error never gets here, and
  // a display failure cannot be marked.
  const settled =
    ctx.attempt >= MAX_GATE_ATTEMPTS &&
    problems.length > 0 &&
    !blocking &&
    !displayProblems.length &&
    canSettle(ctx.ws, id, left, part)
      ? await codeStep(
          ctx,
          "mark what stays unresolved",
          (m: Settled) =>
            `Publishing with ${[
              m.claims && `${m.claims} claim sets labelled uncertain`,
              m.exercises && `${m.exercises} exercises not scored`,
              m.findings && `${m.findings} review notes open`,
            ]
              .filter(Boolean)
              .join(", ")}`,
          () => settle(ctx.ws, c, todo.plan, id, left, part)
        )
      : null
  if (settled) {
    problems.length = 0
    index = readIndex(ctx.ws)
  }

  // The validator's publish checks, once the evidence is complete.
  if (!problems.length)
    problems.push(
      ...(part
        ? partChecks(ctx.ws, id, part, true)
        : validateCourse(id, { root: ctx.ws.root, publish: true })
            .findings.filter((f) => f.level === "error")
            .map((f) => findingProblem(f, id)))
    )
  // Marking changed the course, so it is shown again.
  if (settled && ctx.displayCheck)
    displayProblems = await checkDisplay(settled.hash)
  // On the last attempt a display failure is why nothing publishes, so the
  // *Not built* reason, which quotes the first problem, names it.
  if (ctx.attempt >= MAX_GATE_ATTEMPTS) problems.unshift(...displayProblems)
  else problems.push(...displayProblems)

  const final = await gate(
    ctx,
    "check",
    "checks",
    () => problems,
    () => {
      writeJson(ctx.ws, CHECKED_PATH, {
        courseId: id,
        // Marking what stays unresolved changed the course after the plan.
        hash: settled?.hash ?? todo.plan.courseHash,
      })
      // The lesson's passages, for the source store (v1.2 D20).
      if (part?.kind === "lesson")
        writeJson(
          ctx.ws,
          `passages/${part.id}.json`,
          readPassages(ctx.ws)[part.id] ?? {}
        )
    }
  )
  // The other call site of the switch (v1.5 D18): once Check has passed, the
  // errors this build found in earlier lessons become corrections (D14). None
  // of it is a Check problem, so it adds no attempt.
  if (ctx.corrections && part && !final.length)
    await writeCorrections(ctx, p, part)
  return final.length
    ? { type: "failed", problems: final }
    : {
        type: "passed",
        result: {
          claims: todo.plan.claims.length,
          exercises: todo.plan.solve.length,
          rechecked: {
            claims: todo.claims.length,
            exercises: todo.solve.length,
          },
          ...(settled
            ? {
                unresolved: {
                  claims: settled.claims,
                  exercises: settled.exercises,
                  findings: settled.findings,
                },
              }
            : {}),
        },
      }
}

// Corrections (v1.5 D13–D17).

/** Corrections one build keeps, at most; and checks it makes, at most. */
const MAX_CORRECTIONS = 3
const MAX_CORRECTION_CHECKS = 6

/** A reported error that passed the code checks and awaits its claim check. */
interface Candidate {
  lesson: string
  passage: string
  right: string
  source: string
  exercises: string[]
}

interface CorrectionPlan {
  candidates: Candidate[]
  /** Errors that were not candidates, each with why (the audit's `reason`). */
  rejected: { lesson: string; passage: string; reason: string }[]
}

interface CorrectionCheck {
  ok: boolean
  /** Why it did not pass. */
  reason?: string
}

/** Eight hex digits of a passage's SHA-256: part of a check's step name only. */
const passageHash = (passage: string) =>
  createHash("sha256").update(passage).digest("hex").slice(0, 8)

/**
 * The candidates among this build's errors, in the order found (D13): the
 * first error for each `(lesson, passage)`, kept when its passage is in the
 * lesson's `.md` exactly once, no correction of the course has it, its source
 * is a kept source with text (D15), and no earlier candidate has the same
 * step name.
 */
function planCorrections(
  ctx: StageContext,
  p: Plan,
  part: Part
): CorrectionPlan {
  const c = loadDraft(ctx.ws, p.courseId)
  const sourceText = sourceReader(ctx, p)
  const have = readCorrections(join(ctx.ws.root, courseDir(p.courseId)), null)
  const seen = new Set<string>()
  const names = new Set<string>()
  const plan: CorrectionPlan = { candidates: [], rejected: [] }
  for (const e of knownErrors(ctx, p.courseId, part)) {
    const key = JSON.stringify([e.lesson, e.passage])
    if (seen.has(key)) continue // the same error found again
    seen.add(key)
    const reject = (reason: string) =>
      plan.rejected.push({ lesson: e.lesson, passage: e.passage, reason })
    if (e.right === undefined || e.source === undefined) {
      reject("no correction given")
      continue
    }
    const occurrences =
      ctx.ws.read(briefPath(p.courseId, e.lesson)).split(e.passage).length - 1
    if (occurrences === 0) reject("passage not found")
    else if (occurrences > 1) reject(`passage found ${occurrences} times`)
    else if (have.some((h) => h.lesson === e.lesson && h.passage === e.passage))
      reject("already corrected")
    else if (!sourceText(e.source)) reject("unknown source")
    else {
      const name = `${e.lesson} ${passageHash(e.passage)}`
      if (names.has(name)) {
        reject("duplicate")
        continue
      }
      names.add(name)
      const own = new Set(
        c.lessonsById.get(e.lesson)?.lesson.exercises.map((x) => x.id) ?? []
      )
      plan.candidates.push({
        lesson: e.lesson,
        passage: e.passage,
        right: e.right,
        source: e.source,
        exercises: (e.exercises ?? []).filter((x) => own.has(x)),
      })
    }
  }
  return plan
}

/**
 * One claim check of a candidate: `right` against its source's stored text,
 * as Check checks a lesson's claims. A call that errors or times out, or an
 * answer that does not parse, ends it as `check failed` and never fails the
 * build: the model's error is turned into an empty answer, which the step
 * commits like any answer, so a replay sees the same.
 */
async function checkCorrection(
  ctx: StageContext,
  p: Plan,
  cand: Candidate
): Promise<CorrectionCheck> {
  const s = p.sources.find((x) => x.id === cand.source)!
  const text = sourceReader(ctx, p)(cand.source)
  const quiet: TaskContext = {
    store: ctx.store,
    signal: ctx.signal,
    model: {
      webSearch: ctx.model.webSearch,
      respond: async (task, req, opts) => {
        try {
          return await ctx.model.respond(task, req, opts)
        } catch (e) {
          // A stop, a usage limit or an account problem pauses the build as
          // anywhere else (and the step repeats after Continue); only the
          // call's own failure is turned into an empty answer.
          if (ctx.signal?.aborted || pauseReasonOf(e) !== null) throw e
          return { output: [] }
        }
      },
    },
  }
  try {
    const { value } = await jsonTask(quiet, {
      task: `check correction ${cand.lesson} ${passageHash(cand.passage)}`,
      activity: (v) =>
        `Checked a correction to ${cand.lesson} against ${host(s.url)}: ${v.claims.length} claims`,
      instructions: P.CLAIMS,
      input: [
        `Passages citing ${cand.source}:\n${P.untrusted("claim", cand.right)}`,
        `Source text:\n${P.untrusted(s.url, text.slice(0, PAGE_CHARS))}`,
      ].join("\n\n"),
      schema: ClaimsOut,
    })
    const backed =
      value.claims.length > 0 &&
      value.claims.every(
        (cl) =>
          cl.verdict === "confirmed" && !!cl.quote && quoteFound(cl.quote, text)
      )
    return backed ? { ok: true } : { ok: false, reason: "claim not supported" }
  } catch (e) {
    if (!(e instanceof MalformedOutput)) throw e
    return { ok: false, reason: "check failed" }
  }
}

/**
 * The correction steps of a part build (v1.5 D14): plan, check in order until
 * 3 pass or 6 are checked, keep. A replay takes the same path: the candidates
 * come from the committed plan and each check from its own committed step.
 */
async function writeCorrections(
  ctx: StageContext,
  p: Plan,
  part: Part
): Promise<void> {
  const plan = await codeStep(
    ctx,
    "plan corrections",
    (r: CorrectionPlan) =>
      `Planned ${r.candidates.length} corrections to check${r.rejected.length ? `; ${r.rejected.length} errors cannot be corrections` : ""}`,
    () => planCorrections(ctx, p, part)
  )
  const kept: Candidate[] = []
  const reasons = new Map<string, string>()
  const key = (x: { lesson: string; passage: string }) =>
    JSON.stringify([x.lesson, x.passage])
  for (const r of plan.rejected) reasons.set(key(r), r.reason)
  let checked = 0
  for (const cand of plan.candidates) {
    if (kept.length >= MAX_CORRECTIONS || checked >= MAX_CORRECTION_CHECKS) {
      reasons.set(key(cand), "not checked: the limit was reached")
      continue
    }
    checked += 1
    const r = await checkCorrection(ctx, p, cand)
    if (r.ok) kept.push(cand)
    else reasons.set(key(cand), r.reason!)
  }
  await codeStep(
    ctx,
    "keep corrections",
    (n: number) => `Kept ${n} corrections`,
    () => {
      if (kept.length)
        ctx.ws.write(
          CORRECTIONS_PATH,
          JSON.stringify({ corrections: kept }, null, 1)
        )
      // Each error that published nothing says why, next to the error.
      const all = knownErrors(ctx, p.courseId, part)
      if (all.length)
        ctx.ws.write(
          errorsPath(ctx, p.courseId, part),
          stringify({
            errors: all.map((e) => {
              const reason = reasons.get(key(e))
              return reason ? { ...e, reason } : e
            }),
          })
        )
      return kept.length
    }
  )
}

/** What Check's fixes left unresolved, by kind. */
interface Leftovers {
  claims: {
    key: string
    lesson: string
    source: string
    /** The claims the source confirmed. */
    entries: ClaimEntry[]
    unconfirmed: string[]
  }[]
  exercises: { id: string; lesson: string }[]
  /** Every review finding, when any is open. */
  findings: ReviewEntry[] | null
}

interface Settled {
  claims: number
  exercises: number
  findings: number
  /** The course hash once marked, which the checks now cover. */
  hash: string
}

const briefPath = (courseId: string, lessonId: string) =>
  `${courseDir(courseId)}lessons/${lessonId}.md`

const lessonYamlPath = (courseId: string, lessonId: string) =>
  `${courseDir(courseId)}lessons/${lessonId}.yaml`

/** The brief, if any, and the YAML that hold a lesson's or part's text. */
function settleFiles(id: string, lesson: string, part: Part | null) {
  return part?.kind === "checkpoint"
    ? { md: null, yaml: targetFiles(id, part)[0] }
    : { md: briefPath(id, lesson), yaml: lessonYamlPath(id, lesson) }
}

/** Whether every unconfirmed claim has a passage to label. */
function canSettle(
  ws: Workspace,
  id: string,
  left: Leftovers,
  part: Part | null
): boolean {
  return left.claims.every((x) => {
    const f = settleFiles(id, x.lesson, part)
    return (
      (f.md ? labelUncertain(ws.read(f.md), x.source).count : 0) +
        labelUncertainYaml(ws.read(f.yaml), x.source).count >
      0
    )
  })
}

/** Marks the leftovers in the draft and its evidence, then rewrites the audit. */
function settle(
  ws: Workspace,
  c: ReturnType<typeof loadDraft>,
  plan: CheckPlan,
  id: string,
  left: Leftovers,
  part: Part | null
): Settled {
  const index = readIndex(ws)
  for (const x of left.claims) {
    // Every passage citing the source: the claim may be in either file.
    const f = settleFiles(id, x.lesson, part)
    if (f.md) ws.write(f.md, labelUncertain(ws.read(f.md), x.source).md)
    ws.write(f.yaml, labelUncertainYaml(ws.read(f.yaml), x.source).yaml)
    index.claims[x.key] = {
      // Never reused: the brief changed under it.
      hash: "",
      entries: [
        ...x.entries,
        ...x.unconfirmed.map((claim) => ({
          lesson: x.lesson,
          claim,
          source: x.source,
          locator: "not found in the source",
          verdict: "labelled-uncertain" as const,
        })),
      ],
    }
  }
  const exercises = [...new Map(left.exercises.map((x) => [x.id, x])).values()]
  for (const x of exercises) {
    const path = settleFiles(id, x.lesson, part).yaml
    const yaml = markUnresolved(ws.read(path), x.id)
    if (yaml === null) throw new Error(`No exercise ${x.id} in ${path}`)
    ws.write(path, yaml)
    delete index.solve[x.id]
  }
  if (left.findings)
    index.review = { hash: plan.courseHash, findings: left.findings }
  writeIndex(ws, index)
  writeAudit(ws, c, plan, index, part ? targetAudit(id, part) : undefined)
  return {
    claims: left.claims.length,
    exercises: exercises.length,
    findings: left.findings?.filter((f) => f.open).length ?? 0,
    hash: courseHash(ws, id),
  }
}

// ---------------------------------------------------------------------------
// Publish

async function publish(ctx: StageContext): Promise<StageOutcome> {
  const p = readPlan(ctx.ws)
  const id = p.courseId
  // The exact course that publishes is the one Check passed (FR-017).
  const verified = await codeStep(
    ctx,
    "verify the checked course",
    (r: { problems: Problem[] }) =>
      r.problems.length
        ? "The course differs from the checked one"
        : "Confirmed the course is the one checked",
    () => {
      const problems: Problem[] = []
      const checked = ctx.ws.files().has(CHECKED_PATH)
        ? readJson<{ courseId: string; hash: string }>(ctx.ws, CHECKED_PATH)
        : null
      const hash = courseHash(ctx.ws, id)
      if (!checked || checked.courseId !== id || checked.hash !== hash)
        problems.push({
          message: "The course changed after it was checked",
          files: [],
        })
      const v = validateCourse(id, { root: ctx.ws.root, publish: true })
      problems.push(
        ...v.findings
          .filter((f) => f.level === "error")
          .map((f) => findingProblem(f, id))
      )
      writeJson(ctx.ws, gateFile("publish", ctx.attempt), problems)
      return { problems, hash }
    }
  )
  if (verified.problems.length)
    return { type: "failed", problems: verified.problems }
  let done: { courseId: string }
  try {
    done = await codeStep(
      ctx,
      "publish the course",
      "Published the course",
      () =>
        ctx.publish({
          courseId: id,
          requestId: ctx.request.id,
          root: ctx.ws.root,
          hash: verified.hash,
          ...(ctx.target ? { target: ctx.target } : {}),
        })
    )
  } catch (e) {
    // Another course took the id after Scope chose it. The id is part of the
    // checked course, so no repeat can succeed: the gate fails, and its last
    // attempt ends the build *Not built* rather than pausing it for good.
    if (e instanceof Error && e.name === "PublishConflict")
      return {
        type: "failed",
        problems: [
          {
            message: "Another course already uses this course's id",
            files: [],
          },
        ],
      }
    // The live course with this part added fails its checks (v1.2 D40). The
    // live course did not change, and no attempt can change it either.
    if (e instanceof Error && e.name === "PartRefused")
      return {
        type: "failed",
        problems: [{ message: e.message, files: [], final: true }],
      }
    throw e
  }
  return {
    type: "passed",
    result: { courseId: done.courseId },
    courseId: done.courseId,
  }
}

export const STAGES: Record<
  BuildStage,
  (ctx: StageContext) => Promise<StageOutcome>
> = {
  key_questions: keyQuestions,
  scope,
  research,
  write,
  check,
  publish,
}
