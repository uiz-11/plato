// The course validator (§5.5). `npm run course:validate` is a thin wrapper
// around `validateCourse`; the pipeline loops on its `--json` findings until
// there are no errors.
//
// It reads briefs with the renderer's own parser and directive checks
// (`checkBrief`, `checkInline`, `parseMarkdown`) and marks fill-in answers
// with the app's `normalizeAnswer`, so the validator and the app cannot
// disagree about what a course means.
//
// No `server-only` here: it runs in plain Node.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import type { Nodes, Root as MdastRoot } from "mdast"
import { visit } from "unist-util-visit"
import { parse as parseYaml } from "yaml"
import type { z } from "zod"

import {
  AUDIT_DIR,
  AUDIT_FILES,
  BlindSolveAudit,
  ClaimsAudit,
  ErrorsAudit,
  REVIEW_AREAS,
  ReviewAudit,
} from "./audit"
import { CORRECTIONS_FILE, CorrectionsFile } from "./corrections"
import { briefWordCount } from "./derive"
import {
  contentRoot,
  ContentError,
  loadCourseDir,
  parseContentFile,
  readBuiltTargets,
  type BuiltTargets,
  type LoadedCourse,
} from "./load"
import { normalizeAnswer } from "./normalize"
import {
  checkBrief,
  checkInline,
  CONTENT_LABELS,
  parseMarkdown,
  type RenderContext,
} from "./render"
import {
  CheckpointFile,
  CourseFile,
  Lesson,
  type Course,
  type Exercise,
  type Opt,
  type Policy,
} from "./schema"

// ---------------------------------------------------------------------------
// Findings

/** The §5.5 check areas, plus `markdown` for the brief format (§5.3). */
export type Rule =
  | "schema"
  | "files"
  | "markdown"
  | "references"
  | "placement"
  | "ids"
  | "citations"
  | "analogies"
  | "exercises"
  | "practice"
  | "checkpoints"
  | "coverage"
  | "shape"
  | "policies"
  | "copyright"
  | "audit"
  | "online"

export type Finding = {
  level: "error" | "warning"
  rule: Rule
  /** Relative to the content root, as in `courses/<id>/lessons/<lesson>.yaml`. */
  file: string
  /** The YAML path inside `file`; empty for a brief (its message names the line). */
  path: (string | number)[]
  message: string
}

export type ValidationResult = {
  courseId: string
  /** No errors. Warnings do not fail a run. */
  ok: boolean
  findings: Finding[]
}

export type ValidateOptions = {
  /** Defaults to `contentRoot()`. */
  root?: string
  /** Also run the publish checks on `_audit/` (§11.3). */
  publish?: boolean
}

class Findings {
  readonly list: Finding[] = []
  error(rule: Rule, file: string, path: Finding["path"], message: string) {
    this.list.push({ level: "error", rule, file, path, message })
  }
  warn(rule: Rule, file: string, path: Finding["path"], message: string) {
    this.list.push({ level: "warning", rule, file, path, message })
  }
  fromContentError(error: ContentError) {
    for (const i of error.issues)
      this.error("schema", error.file, i.path, i.message)
  }
  get errorCount() {
    return this.list.filter((f) => f.level === "error").length
  }
}

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** "line 12: " for a brief node. */
const at = (node: Nodes | undefined) =>
  node?.position ? `line ${node.position.start.line}: ` : ""

const quote = (s: string) => JSON.stringify(s)

// ---------------------------------------------------------------------------
// Entry point

/**
 * Validates `courses/<courseId>/` under the content root. Never throws for
 * content problems; they are findings.
 */
export function validateCourse(
  courseId: string,
  opts: ValidateOptions = {}
): ValidationResult {
  const root = opts.root ?? contentRoot()
  const out = new Findings()
  const result = () => ({
    courseId,
    ok: out.errorCount === 0,
    findings: out.list,
  })

  const base = `courses/${courseId}`
  const dir = join(root, "courses", courseId)
  if (!ID.test(courseId)) {
    out.error("files", base, [], "a course id must be kebab-case")
    return result()
  }

  if (!isDir(dir)) {
    out.error("files", base, [], "course folder not found")
    return result()
  }

  const loaded = load(dir, root, base, out)
  if (!loaded) return result()

  const v = new CourseChecks(loaded, base, out)
  v.run()
  if (opts.publish) checkAudit(loaded, v, root, base, out)
  checkCorrections(dir, base, loaded, out)
  return result()
}

/**
 * `corrections.yaml` of an in-app course (v1.5 D19), when it has one: the
 * file parses, and every correction names a lesson the course has, a source
 * of the course and exercises of that lesson.
 */
function checkCorrections(
  dir: string,
  base: string,
  loaded: LoadedCourse,
  out: Findings
) {
  const path = join(dir, CORRECTIONS_FILE)
  if (!existsSync(path)) return
  const file = `${base}/${CORRECTIONS_FILE}`
  let raw: unknown
  try {
    raw = parseYaml(readFileSync(path, "utf8"), { schema: "failsafe" })
  } catch {
    out.error("schema", file, [], "not valid YAML")
    return
  }
  const parsed = CorrectionsFile.safeParse(raw)
  if (!parsed.success) {
    for (const i of parsed.error.issues)
      out.error("schema", file, i.path as (string | number)[], i.message)
    return
  }
  parsed.data.corrections.forEach((c, n) => {
    const where = ["corrections", n] as (string | number)[]
    const lesson = loaded.lessonsById.get(c.lesson)
    if (!lesson)
      out.error(
        "schema",
        file,
        [...where, "lesson"],
        "a lesson the course does not have"
      )
    else {
      const own = new Set(lesson.lesson.exercises.map((x) => x.id))
      c.exercises.forEach((id, k) => {
        if (!own.has(id))
          out.error(
            "schema",
            file,
            [...where, "exercises", k],
            "an exercise the lesson does not have"
          )
      })
    }
    if (!loaded.course.sources.some((s) => s.id === c.source))
      out.error(
        "schema",
        file,
        [...where, "source"],
        "not a source of the course"
      )
  })
}

// ---------------------------------------------------------------------------
// Loading and files

/**
 * Parses every file on its own first, so one run reports every file that
 * fails the schema, then loads the course the way the app does.
 */
function load(
  dir: string,
  root: string,
  base: string,
  out: Findings
): LoadedCourse | null {
  const courseFile = `${base}/course.yaml`
  let course: Course
  try {
    course = parseContentFile(
      CourseFile,
      root,
      join(dir, "course.yaml"),
      "yaml"
    )
  } catch (error) {
    if (!(error instanceof ContentError)) throw error
    out.fromContentError(error)
    // Still check the lessons there are, so one run reports them too
    // (issue #62: they surfaced only after course.yaml was fixed).
    for (const name of lessonYamls(dir))
      checkLessonFile(root, dir, base, name.slice(0, -".yaml".length), out)
    checkStrayFiles(dir, base, null, null, out)
    return null
  }
  const folderId = base.split("/").at(-1)!
  if (course.id !== folderId)
    out.error(
      "schema",
      courseFile,
      ["id"],
      `${quote(course.id)} does not match the folder ${quote(folderId)}`
    )

  const listed = new Set<string>()
  course.modules.forEach((m, mi) =>
    m.lessons.forEach((lessonId, li) => {
      if (listed.has(lessonId))
        out.error(
          "files",
          courseFile,
          ["modules", mi, "lessons", li],
          `lesson ${quote(lessonId)} is listed more than once; each lesson belongs to exactly one module`
        )
      listed.add(lessonId)
    })
  )

  // An in-app course has only what `built.json` lists (v1.2 D9).
  let built: BuiltTargets | null = null
  if (course.lessonOutlines)
    try {
      built = readBuiltTargets(root, dir, course)
    } catch (error) {
      if (!(error instanceof ContentError)) throw error
      out.fromContentError(error)
      return null
    }

  for (const lessonId of built?.lessons ?? listed)
    checkLessonFile(root, dir, base, lessonId, out)
  for (const moduleId of built?.checkpoints ?? [])
    try {
      parseContentFile(
        CheckpointFile,
        root,
        join(dir, "checkpoints", `${moduleId}.yaml`),
        "yaml"
      )
    } catch (error) {
      if (!(error instanceof ContentError)) throw error
      out.fromContentError(error)
    }

  checkStrayFiles(dir, base, listed, built, out)
  if (out.errorCount) return null
  try {
    return loadCourseDir(dir, null, root)
  } catch (error) {
    if (!(error instanceof ContentError)) throw error
    out.fromContentError(error)
    return null
  }
}

const COURSE_ENTRIES: Record<string, "file" | "dir"> = {
  "course.yaml": "file",
  lessons: "dir",
  assets: "dir",
  [AUDIT_DIR]: "dir",
}

/** `<id>.yaml` names in the course's `lessons/` folder. */
function lessonYamls(dir: string): string[] {
  const lessons = join(dir, "lessons")
  if (!isDir(lessons)) return []
  return readdirSync(lessons)
    .filter((n) => n.endsWith(".yaml") && ID.test(n.slice(0, -5)))
    .sort()
}

/** One lesson's YAML against the schema, and its brief exists. */
function checkLessonFile(
  root: string,
  dir: string,
  base: string,
  lessonId: string,
  out: Findings
) {
  const yaml = join(dir, "lessons", `${lessonId}.yaml`)
  const file = `${base}/lessons/${lessonId}.yaml`
  try {
    const lesson = parseContentFile(Lesson, root, yaml, "yaml")
    if (lesson.id !== lessonId)
      out.error(
        "schema",
        file,
        ["id"],
        `${quote(lesson.id)} does not match the file name ${quote(lessonId)}`
      )
  } catch (error) {
    if (!(error instanceof ContentError)) throw error
    out.fromContentError(error)
  }
  if (!existsSync(join(dir, "lessons", `${lessonId}.md`)))
    out.error(
      "schema",
      `${base}/lessons/${lessonId}.md`,
      [],
      "file not found: every lesson needs a brief"
    )
}

/** What an in-app course folder also holds (v1.2 D1). */
const IN_APP_ENTRIES: Record<string, "file" | "dir"> = {
  "built.json": "file",
  "corrections.yaml": "file",
  checkpoints: "dir",
}

/**
 * No stray files: only `course.yaml`, the listed lessons' `.yaml` and `.md`,
 * SVGs in `assets/` (unused ones are caught once briefs are read) and
 * `_audit/`, whose contents the publish checks own. An in-app course also has
 * `built.json` and its listed checkpoints, and lesson files only for the
 * lessons it lists. Dotfiles are ignored.
 */
function checkStrayFiles(
  dir: string,
  base: string,
  listed: Set<string> | null,
  built: BuiltTargets | null,
  out: Findings
) {
  for (const name of visible(dir)) {
    const kind =
      COURSE_ENTRIES[name] ?? (built ? IN_APP_ENTRIES[name] : undefined)
    const actual = isDir(join(dir, name)) ? "dir" : "file"
    if (kind !== actual)
      out.error(
        "files",
        `${base}/${name}`,
        [],
        "stray file: a course folder holds only course.yaml, lessons/, assets/ and _audit/"
      )
  }
  if (listed && isDir(join(dir, "lessons")))
    for (const name of visible(join(dir, "lessons"))) {
      const m = /^(.+)\.(yaml|md)$/.exec(name)
      const wanted = built?.lessons ?? listed
      if (m && wanted.has(m[1]) && !isDir(join(dir, "lessons", name))) continue
      out.error(
        "files",
        `${base}/lessons/${name}`,
        [],
        !m
          ? "stray file: lessons/ holds only <lesson-id>.yaml and <lesson-id>.md"
          : listed.has(m[1])
            ? `lesson ${quote(m[1])} is not listed in built.json`
            : `lesson ${quote(m[1])} is not in any module of course.yaml`
      )
    }
  if (built && isDir(join(dir, "checkpoints")))
    for (const name of visible(join(dir, "checkpoints"))) {
      const m = /^(.+)\.yaml$/.exec(name)
      if (m && built.checkpoints.has(m[1])) continue
      out.error(
        "files",
        `${base}/checkpoints/${name}`,
        [],
        "stray file: checkpoints/ holds only the checkpoints built.json lists"
      )
    }
  if (isDir(join(dir, "assets")))
    for (const name of visible(join(dir, "assets")))
      if (
        !name.toLowerCase().endsWith(".svg") ||
        isDir(join(dir, "assets", name))
      )
        out.error(
          "files",
          `${base}/assets/${name}`,
          [],
          "stray file: assets/ holds only .svg figures"
        )
}

function visible(dir: string): string[] {
  return readdirSync(dir)
    .filter((n) => !n.startsWith("."))
    .sort()
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Structure checks

type Where = { file: string; path: Finding["path"] }

/** One inline `Md` value and where it is. */
type InlineField = Where & { value: string; blank?: boolean }

type BriefInfo = {
  file: string
  tree: MdastRoot
  anchors: Map<string, Nodes[]>
  analogies: Map<string, Nodes[]>
  guesses: Map<string, Nodes[]>
  misconceptions: Map<string, Nodes[]>
  figures: string[]
}

type ExerciseInfo = {
  exercise: Exercise
  /** Empty for an exercise of an in-app checkpoint file. */
  lessonId: string
  where: Where
}

class CourseChecks {
  readonly courseFile: string
  /** Lesson id → its brief, parsed. */
  readonly briefs = new Map<string, BriefInfo>()
  /** Lesson id → sources cited in its brief and inline fields. */
  readonly citedByLesson = new Map<string, Set<string>>()
  /** In-app checkpoint (module id) → sources its exercises cite. */
  readonly citedByCheckpoint = new Map<string, Set<string>>()
  /** The outline of an in-app course; null for a v1 course. */
  readonly entries: NonNullable<Course["lessonOutlines"]> | null
  /** Sources cited in `outOfScope` and `policyNote`. */
  readonly citedByCourse = new Set<string>()
  readonly exercises = new Map<string, ExerciseInfo>()
  /** Concept id → the lesson that teaches it. */
  readonly conceptLesson = new Map<string, string>()
  readonly moduleOfLesson = new Map<string, string>()
  readonly misconceptionIds = new Set<string>()
  private contestedLabels = 0

  constructor(
    readonly c: LoadedCourse,
    readonly base: string,
    readonly out: Findings
  ) {
    this.courseFile = `${base}/course.yaml`
    this.entries = c.course.lessonOutlines ?? null
    for (const m of c.course.modules)
      for (const l of m.lessons) this.moduleOfLesson.set(l, m.id)
    for (const { lesson } of c.lessons) {
      for (const concept of lesson.concepts)
        if (!this.conceptLesson.has(concept.id))
          this.conceptLesson.set(concept.id, lesson.id)
      for (const m of lesson.misconceptions) this.misconceptionIds.add(m.id)
      lesson.exercises.forEach((exercise, i) => {
        if (!this.exercises.has(exercise.id))
          this.exercises.set(exercise.id, {
            exercise,
            lessonId: lesson.id,
            where: { file: this.yaml(lesson.id), path: ["exercises", i] },
          })
      })
    }
    for (const [moduleId, exercise, i] of this.checkpointFileExercises())
      if (!this.exercises.has(exercise.id))
        this.exercises.set(exercise.id, {
          exercise,
          lessonId: "",
          where: { file: this.checkpoint(moduleId), path: ["exercises", i] },
        })
  }

  /** The exercises of an in-app course's checkpoint files. */
  private checkpointFileExercises(): [string, Exercise, number][] {
    if (!this.entries) return []
    return [...this.c.checkpoints].flatMap(([moduleId, list]) =>
      list.map((e, i): [string, Exercise, number] => [moduleId, e, i])
    )
  }

  /** `built.json` is in publication order (D2). */
  private publicationOrder(): readonly string[] {
    const { dir, course } = this.c
    return readBuiltTargets(dir, dir, course).order
  }

  private lastPublishedLesson(): string | undefined {
    return this.publicationOrder()
      .findLast((t) => t.startsWith("lesson-"))
      ?.slice("lesson-".length)
  }

  checkpoint(moduleId: string) {
    return `${this.base}/checkpoints/${moduleId}.yaml`
  }

  yaml(lessonId: string) {
    return `${this.base}/lessons/${lessonId}.yaml`
  }
  md(lessonId: string) {
    return `${this.base}/lessons/${lessonId}.md`
  }

  run() {
    this.markdown()
    this.ids()
    this.references()
    this.placement()
    this.citations()
    this.analogies()
    this.exerciseRules()
    this.practice()
    this.checkpoints()
    this.coverage()
    this.shape()
    this.policies()
    this.copyright()
    this.assets()
    this.listedAssets()
    if (this.entries) this.outlineRules(this.entries)
  }

  // --- Markdown: the brief format and every inline field ------------------

  private markdown() {
    const { c, out } = this
    const courseCtx: RenderContext = { sourceNumbers: c.sourceNumbers }
    const courseFields: InlineField[] = [
      {
        file: this.courseFile,
        path: ["outOfScope"],
        value: c.course.outOfScope,
      },
    ]
    if (c.course.policyNote)
      courseFields.push({
        file: this.courseFile,
        path: ["policyNote"],
        value: c.course.policyNote,
      })
    for (const f of courseFields) this.inline(f, courseCtx, this.citedByCourse)
    for (const f of coursePlainFields(c.course, this.courseFile)) this.plain(f)

    for (const [moduleId, e, i] of this.checkpointFileExercises()) {
      const file = this.checkpoint(moduleId)
      const cited = setFor(this.citedByCheckpoint, moduleId)
      for (const f of exerciseInlineFields(e, file, ["exercises", i]))
        this.inline(f, courseCtx, cited)
      for (const f of exercisePlainFields(e, file, ["exercises", i]))
        this.plain(f)
    }

    for (const { lesson, brief } of c.lessons) {
      const file = this.md(lesson.id)
      const ctx: RenderContext = {
        sourceNumbers: c.sourceNumbers,
        lesson,
        assetsDir: join(c.dir, "assets"),
      }
      for (const issue of checkBrief(brief, ctx))
        out.error(
          issue.sanitized ? "files" : "markdown",
          file,
          [],
          issue.message
        )

      const tree = parseMarkdown(brief)
      const info = briefInfo(file, tree)
      this.briefs.set(lesson.id, info)
      const cited = setFor(this.citedByLesson, lesson.id)
      this.cite(cited, tree)

      const h1 = tree.children.filter(
        (n) => n.type === "heading" && n.depth === 1
      )
      const first = tree.children.find((n) => n.type !== "definition")
      if (h1.length !== 1 || first !== h1[0])
        out.error(
          "markdown",
          file,
          [],
          `${at(h1[1] ?? first)}a brief starts with its one # Title heading (found ${h1.length})`
        )

      for (const f of lessonInlineFields(lesson, this.yaml(lesson.id)))
        this.inline(f, ctx, cited)
      for (const f of lessonPlainFields(lesson, this.yaml(lesson.id)))
        this.plain(f)
    }
  }

  /** A plain-text field shown literally must not carry Markdown syntax. */
  private plain(f: PlainField) {
    const markup = plainTextMarkup(f.value, { codeSpans: f.codeSpans })
    if (markup)
      this.out.error(
        "markdown",
        f.file,
        f.path,
        `plain text, not Markdown: ${markup} would show literally; write it in words, or move it to a Markdown field`
      )
  }

  private inline(f: InlineField, ctx: RenderContext, cited: Set<string>) {
    for (const issue of checkInline(f.value, ctx, { blank: f.blank }))
      this.out.error("markdown", f.file, f.path, issue.message)
    this.cite(cited, parseMarkdown(f.value))
  }

  /** Records `:cite` sources into `set` and counts `:contested` labels. */
  private cite(set: Set<string>, tree: MdastRoot) {
    visit(tree, "textDirective", (node) => {
      if (node.name === "cite")
        for (const id of plainText(node).split(","))
          if (id.trim()) set.add(id.trim())
      if (node.name === "contested") this.contestedLabels += 1
    })
  }

  // --- Ids ----------------------------------------------------------------

  /** Ids inside a course are unique across all kinds (§5.1). */
  private ids() {
    const { c, out } = this
    type Use = { what: string; target?: { name: string; file: string } }
    const seen = new Map<string, Use[]>()
    const add = (id: string, what: string, target?: Use["target"]) =>
      seen.set(id, [...(seen.get(id) ?? []), { what, target }])
    const order = this.entries ? this.publicationOrder() : []

    for (const s of c.course.sources) add(s.id, "a source")
    // An outline's ids are taken whether or not their lesson is built (D6).
    for (const entry of this.entries ?? []) {
      add(entry.id, "a lesson")
      for (const x of entry.concepts) add(x.id, `a concept in ${entry.id}`)
    }
    for (const [moduleId, e] of this.checkpointFileExercises())
      add(e.id, `an exercise in the checkpoint of ${moduleId}`, {
        name: `checkpoint-${moduleId}`,
        file: this.checkpoint(moduleId),
      })
    for (const { lesson } of c.lessons) {
      const target = (file: string) => ({ name: `lesson-${lesson.id}`, file })
      const yaml = target(this.yaml(lesson.id))
      const md = target(this.md(lesson.id))
      const entry = this.entries?.find((x) => x.id === lesson.id)
      if (!entry) add(lesson.id, "a lesson")
      for (const x of lesson.concepts)
        if (!entry?.concepts.some((y) => y.id === x.id))
          add(x.id, `a concept in ${lesson.id}`, yaml)
      for (const x of lesson.guesses) add(x.id, `a guess in ${lesson.id}`, yaml)
      for (const x of lesson.misconceptions)
        add(x.id, `a misconception in ${lesson.id}`, yaml)
      for (const x of lesson.exercises)
        add(x.id, `an exercise in ${lesson.id}`, yaml)
      const brief = this.briefs.get(lesson.id)!
      for (const [id, nodes] of brief.anchors)
        nodes.forEach(() => add(id, `an anchor in ${lesson.id}.md`, md))
      for (const [id, nodes] of brief.analogies)
        nodes.forEach(() => add(id, `an analogy in ${lesson.id}.md`, md))
    }
    for (const [id, uses] of seen) {
      if (uses.length < 2) continue
      // An outline never changes, so the repeat to fix is in the file of the
      // target published last.
      const [latest] = this.entries
        ? uses
            .flatMap((u) => u.target ?? [])
            .sort((a, b) => order.indexOf(b.name) - order.indexOf(a.name))
        : []
      out.error(
        "ids",
        latest?.file ?? this.courseFile,
        [],
        `id ${quote(id)} is used more than once (${uses.map((u) => u.what).join(", ")}); ids are unique within a course, and each concept and misconception belongs to one lesson`
      )
    }

    const qids = new Set<string>()
    c.course.keyQuestions.forEach((q, i) => {
      if (qids.has(q.id))
        out.error(
          "ids",
          this.courseFile,
          ["keyQuestions", i, "id"],
          `key question ${q.id} is listed twice`
        )
      qids.add(q.id)
    })

    for (const { lesson } of c.lessons) {
      const file = this.yaml(lesson.id)
      const beyondIds = new Set<string>()
      const beyond = [
        ...lesson.beyond.simplified.map((s, i) => ({
          id: s.id,
          path: ["beyond", "simplified", i, "id"],
        })),
        ...lesson.beyond.notCovered.map((s, i) => ({
          id: s.id,
          path: ["beyond", "notCovered", i, "id"],
        })),
      ]
      for (const b of beyond) {
        if (beyondIds.has(b.id))
          out.error(
            "ids",
            file,
            b.path,
            `${quote(b.id)} is used by two Beyond this lesson entries`
          )
        beyondIds.add(b.id)
      }
    }
  }

  // --- References -----------------------------------------------------------

  private references() {
    const { c, out } = this
    const qids = new Set<string>(c.course.keyQuestions.map((q) => q.id))
    const q = (value: string, file: string, path: Finding["path"]) => {
      if (!qids.has(value))
        out.error(
          "references",
          file,
          path,
          `unknown key question ${quote(value)}`
        )
    }

    for (const { lesson } of c.lessons) {
      const file = this.yaml(lesson.id)
      const brief = this.briefs.get(lesson.id)!
      lesson.keyQuestions.forEach((k, i) => q(k, file, ["keyQuestions", i]))
      if (lesson.hook) q(lesson.hook.keyQuestion, file, ["hook", "keyQuestion"])
      for (const [kind, list] of [
        ["simplified", lesson.beyond.simplified],
        ["notCovered", lesson.beyond.notCovered],
      ] as const)
        list.forEach((entry, i) =>
          entry.links.forEach((link, j) => {
            if (link.recommended)
              q(link.recommended, file, [
                "beyond",
                kind,
                i,
                "links",
                j,
                "recommended",
              ])
          })
        )

      lesson.guesses.forEach((g, i) => {
        this.options(g.options, file, ["guesses", i, "options"])
        if (!g.options.some((o) => o.id === g.correct))
          out.error(
            "references",
            file,
            ["guesses", i, "correct"],
            `${quote(g.correct)} is not one of the guess's options`
          )
      })

      lesson.beyond.simplified.forEach((s, i) => {
        if (s.analogy && !brief.analogies.has(s.analogy))
          out.error(
            "references",
            file,
            ["beyond", "simplified", i, "analogy"],
            `the brief has no analogy block ${quote(s.analogy)}`
          )
      })

      lesson.exercises.forEach((e, i) =>
        this.exerciseReferences(e, file, ["exercises", i])
      )
    }
    for (const [moduleId, e, i] of this.checkpointFileExercises())
      this.exerciseReferences(e, this.checkpoint(moduleId), ["exercises", i])

    c.course.modules.forEach((m, mi) =>
      m.checkpoint.forEach((id, i) => {
        if (!this.exercises.has(id))
          out.error(
            "references",
            this.courseFile,
            ["modules", mi, "checkpoint", i],
            `unknown exercise ${quote(id)}`
          )
      })
    )
  }

  private exerciseReferences(e: Exercise, file: string, path: Finding["path"]) {
    const { out } = this
    e.concepts.forEach((id, j) => {
      if (!this.conceptLesson.has(id))
        out.error(
          "references",
          file,
          [...path, "concepts", j],
          `unknown concept ${quote(id)}`
        )
    })
    const key = (
      list: Opt[],
      listName: string,
      keyName: string,
      value: string
    ) => {
      this.options(list, file, [...path, listName])
      if (!list.some((o) => o.id === value))
        out.error(
          "references",
          file,
          [...path, keyName],
          `${quote(value)} is not one of the exercise's ${listName}`
        )
    }
    if (e.type === "mc" || e.type === "scenario")
      key(e.options, "options", "correct", e.correct)
    if (e.type === "spot") {
      key(e.sentences, "sentences", "faulty", e.faulty)
      key(e.fixes, "fixes", "correctFix", e.correctFix)
    }
    if (![...this.briefs.values()].some((b) => b.anchors.has(e.anchor)))
      out.error(
        "references",
        file,
        [...path, "anchor"],
        `no brief has the anchor ${quote(e.anchor)}`
      )
  }

  /** An option list: misconceptions resolve, ids are unique, texts distinct. */
  private options(list: Opt[], file: string, path: Finding["path"]) {
    const ids = new Set<string>()
    const texts = new Map<string, string>()
    list.forEach((o, i) => {
      if (o.misconception && !this.misconceptionIds.has(o.misconception))
        this.out.error(
          "references",
          file,
          [...path, i, "misconception"],
          `unknown misconception ${quote(o.misconception)}`
        )
      if (ids.has(o.id))
        this.out.error(
          "ids",
          file,
          [...path, i, "id"],
          `option id ${quote(o.id)} is used twice in this list`
        )
      ids.add(o.id)
      const t = o.text.trim().replace(/\s+/g, " ").toLowerCase()
      const other = texts.get(t)
      if (other)
        this.out.error(
          "exercises",
          file,
          [...path, i, "text"],
          `option text repeats ${quote(other)}; option texts are distinct`
        )
      else texts.set(t, o.id)
    })
  }

  // --- Placement ------------------------------------------------------------

  private placement() {
    for (const { lesson } of this.c.lessons) {
      const brief = this.briefs.get(lesson.id)!
      const check = (
        list: { id: string }[],
        placed: Map<string, Nodes[]>,
        kind: "guess" | "misconception"
      ) =>
        list.forEach((x, i) => {
          const n = placed.get(x.id)?.length ?? 0
          if (n !== 1)
            this.out.error(
              "placement",
              this.yaml(lesson.id),
              [kind === "guess" ? "guesses" : "misconceptions", i],
              `${kind} ${quote(x.id)} is placed in the brief ${n} times; place it exactly once with ::${kind}{#${x.id}}`
            )
        })
      check(lesson.guesses, brief.guesses, "guess")
      check(lesson.misconceptions, brief.misconceptions, "misconception")
    }
  }

  // --- Citations ------------------------------------------------------------

  private citations() {
    const { c, out } = this
    for (const { lesson } of c.lessons) {
      const brief = this.briefs.get(lesson.id)!
      for (const node of uncitedBlocks(brief.tree))
        out.error(
          "citations",
          brief.file,
          [],
          `${at(node)}${node.type === "listItem" ? "list item" : "paragraph"} has no :cite or content label (:general, :uncertain, :contested)`
        )
    }
    // An outline's sources are accounted for by naming them (D6): a lesson
    // that is not built yet cites nothing.
    const used = new Set(this.citedByCourse)
    for (const set of this.citedByLesson.values())
      for (const id of set) used.add(id)
    for (const entry of this.entries ?? [])
      for (const id of entry.sources) used.add(id)
    c.course.sources.forEach((s, i) => {
      if (!used.has(s.id))
        out.error(
          "citations",
          this.courseFile,
          ["sources", i],
          this.entries
            ? `source ${quote(s.id)} is named by no lesson and not cited by the course`
            : `source ${quote(s.id)} is never cited`
        )
    })
  }

  // --- Analogies ------------------------------------------------------------

  private analogies() {
    for (const { lesson } of this.c.lessons) {
      const brief = this.briefs.get(lesson.id)!
      const referenced = new Set(lesson.beyond.simplified.map((s) => s.analogy))
      for (const [id, nodes] of brief.analogies)
        if (!referenced.has(id))
          this.out.error(
            "analogies",
            brief.file,
            [],
            `${at(nodes[0])}analogy ${quote(id)} is not referenced by a beyond.simplified entry, which says where it breaks down`
          )
    }
  }

  // --- Exercises ------------------------------------------------------------

  private exerciseRules() {
    const { out } = this
    const checkpointModule = new Map<string, string>()
    for (const m of this.c.course.modules)
      for (const id of m.checkpoint) checkpointModule.set(id, m.id)

    for (const [id, { exercise: e, lessonId, where }] of this.exercises) {
      const { file, path } = where
      if (e.type === "fill") {
        const blanks = countBlanks(e.prompt)
        if (blanks !== 1)
          out.error(
            "exercises",
            file,
            [...path, "prompt"],
            `a fill-in prompt has exactly one blank (3+ underscores); found ${blanks}`
          )
        const seen = new Map<string, string>()
        e.accepted.forEach((a, i) => {
          const n = normalizeAnswer(a)
          if (!n)
            out.error(
              "exercises",
              file,
              [...path, "accepted", i],
              `${quote(a)} is empty after normalizing`
            )
          else if (seen.has(n))
            out.error(
              "exercises",
              file,
              [...path, "accepted", i],
              `${quote(a)} is the same answer as ${quote(seen.get(n)!)} after normalizing`
            )
          else seen.set(n, a)
        })
      }
      if (e.type === "short" && e.unresolved)
        out.error(
          "exercises",
          file,
          [...path, "unresolved"],
          "a short answer is never blind-solved, so it cannot be unresolved"
        )
      if (e.type === "short" && e.pool === "review")
        out.error(
          "exercises",
          file,
          [...path, "pool"],
          "short answers are allowed in the recall and checkpoint pools only"
        )

      if (e.pool === "recall" || e.pool === "review") {
        if (e.concepts.length !== 1)
          out.error(
            "exercises",
            file,
            [...path, "concepts"],
            `a ${e.pool} exercise tags exactly one concept (found ${e.concepts.length})`
          )
        e.concepts.forEach((cid, j) => {
          const owner = this.conceptLesson.get(cid)
          if (owner && owner !== lessonId)
            out.error(
              "exercises",
              file,
              [...path, "concepts", j],
              `concept ${quote(cid)} is taught in ${owner}; a ${e.pool} exercise tags a concept of its own lesson`
            )
        })
      } else {
        const moduleId = checkpointModule.get(id)
        if (moduleId)
          e.concepts.forEach((cid, j) => {
            const owner = this.conceptLesson.get(cid)
            if (owner && this.moduleOfLesson.get(owner) !== moduleId)
              out.error(
                "exercises",
                file,
                [...path, "concepts", j],
                `concept ${quote(cid)} is taught outside module ${quote(moduleId)}; a checkpoint exercise tags concepts of its module`
              )
          })
      }

      const teaching = new Set(
        e.concepts.map((cid) => this.conceptLesson.get(cid)).filter(Boolean)
      )
      const anchorLessons = [...this.briefs]
        .filter(([, b]) => b.anchors.has(e.anchor))
        .map(([l]) => l)
      if (anchorLessons.length && !anchorLessons.some((l) => teaching.has(l)))
        out.error(
          "exercises",
          file,
          [...path, "anchor"],
          `anchor ${quote(e.anchor)} is in ${anchorLessons.join(", ")}, which teaches none of the exercise's concepts`
        )
    }
  }

  // --- Enough practice ------------------------------------------------------

  private practice() {
    for (const { lesson } of this.c.lessons)
      lesson.concepts.forEach((concept, i) => {
        const tagged = [...this.exercises.values()].filter((x) =>
          x.exercise.concepts.includes(concept.id)
        )
        for (const pool of ["recall", "review"] as const)
          if (!tagged.some((x) => x.exercise.pool === pool))
            this.out.error(
              "practice",
              this.yaml(lesson.id),
              ["concepts", i],
              `concept ${quote(concept.id)} has no ${pool} exercise`
            )
      })
  }

  // --- Checkpoints ----------------------------------------------------------

  private checkpoints() {
    const { c, out } = this
    const [min, max] = c.course.kind === "mini" ? [4, 12] : [6, 12]
    const uses = new Map<string, number>()

    c.course.modules.forEach((m, mi) => {
      // An in-app checkpoint is checked once it is built (D7).
      if (this.entries && !c.checkpoints.has(m.id)) return
      const missing = m.lessons.filter((l) => !c.lessonsById.has(l))
      if (missing.length)
        out.error(
          "checkpoints",
          this.checkpoint(m.id),
          [],
          `a checkpoint needs every lesson of its module built (missing ${missing.map(quote).join(", ")})`
        )
      // In-app, the checkpoint's own file is what a build can change.
      const file = this.entries ? this.checkpoint(m.id) : this.courseFile
      const path = this.entries ? ["exercises"] : ["modules", mi, "checkpoint"]
      if (m.checkpoint.length < min || m.checkpoint.length > max)
        out.error(
          "checkpoints",
          file,
          path,
          `a ${c.course.kind} course's checkpoint has ${min}–${max} exercises (found ${m.checkpoint.length})`
        )
      const tagged = new Set<string>()
      m.checkpoint.forEach((id, i) => {
        uses.set(id, (uses.get(id) ?? 0) + 1)
        const x = this.exercises.get(id)
        if (!x) return
        if (x.exercise.pool !== "checkpoint")
          out.error(
            "checkpoints",
            file,
            [...path, i],
            `exercise ${quote(id)} is in the ${x.exercise.pool} pool; checkpoints use checkpoint exercises only`
          )
        for (const cid of x.exercise.concepts) {
          const l = this.conceptLesson.get(cid)
          if (l) tagged.add(l)
        }
      })
      m.lessons.forEach((l, li) => {
        if (!tagged.has(l))
          out.error(
            "checkpoints",
            file,
            this.entries ? path : ["modules", mi, "lessons", li],
            `the checkpoint of ${quote(m.id)} has no exercise on lesson ${quote(l)}`
          )
      })
    })

    for (const [id, { exercise, where }] of this.exercises) {
      const n = uses.get(id) ?? 0
      if (exercise.pool === "checkpoint" && n !== 1)
        out.error(
          "checkpoints",
          where.file,
          where.path,
          n
            ? `checkpoint exercise ${quote(id)} is used ${n} times; each is in exactly one checkpoint`
            : `checkpoint exercise ${quote(id)} is in no module's checkpoint`
        )
    }
  }

  // --- Coverage -------------------------------------------------------------

  private coverage() {
    const { c, out } = this
    const advanced = new Set(c.outline.flatMap((l) => l.keyQuestions))
    c.course.keyQuestions.forEach((q, i) => {
      if (!advanced.has(q.id))
        out.error(
          "coverage",
          this.courseFile,
          ["keyQuestions", i],
          `key question ${q.id} is advanced by no lesson`
        )
    })
    c.lessons.forEach(({ lesson }) => {
      const last = lesson.id === c.outline.at(-1)?.id
      if (last && lesson.hook)
        out.error(
          "coverage",
          this.yaml(lesson.id),
          ["hook"],
          "the course's last lesson has no hook"
        )
      if (!last && !lesson.hook)
        out.error(
          "coverage",
          this.yaml(lesson.id),
          [],
          "every lesson except the course's last has a hook"
        )
    })
  }

  // --- Course shape ---------------------------------------------------------

  private shape() {
    const { c, out } = this
    if (c.course.kind === "mini") {
      if (c.course.modules.length !== 1)
        out.error(
          "shape",
          this.courseFile,
          ["modules"],
          `a mini-course has exactly 1 module (found ${c.course.modules.length})`
        )
      if (c.outline.length < 1 || c.outline.length > 2)
        out.error(
          "shape",
          this.courseFile,
          ["modules"],
          `a mini-course has 1–2 lessons (found ${c.outline.length})`
        )
    }
    for (const { lesson, brief } of c.lessons) {
      const file = this.yaml(lesson.id)
      const links = [
        ...lesson.beyond.simplified,
        ...lesson.beyond.notCovered,
      ].flatMap((b) => b.links)
      const recommended = links.filter((l) => l.recommended).length
      if (recommended > 1)
        out.error(
          "shape",
          file,
          ["beyond"],
          `at most one Go deeper link per lesson is recommended (found ${recommended})`
        )
      if (links.length < 2 || links.length > 3)
        out.warn(
          "shape",
          file,
          ["beyond"],
          `a lesson usually has 2–3 Go deeper links (found ${links.length})`
        )
      const words = briefWordCount(brief)
      if (words < 700 || words > 1800)
        out.warn(
          "shape",
          this.md(lesson.id),
          [],
          `a brief is usually 700–1,800 words (found ${words})`
        )
    }
  }

  // --- Policies -------------------------------------------------------------

  private policies() {
    const { c, out } = this
    const has = (p: Policy) => c.course.policies.includes(p)
    if (has("narrow") && c.course.kind !== "mini")
      out.error(
        "policies",
        this.courseFile,
        ["kind"],
        "a narrow topic is a mini-course (kind: mini)"
      )
    if (has("contested")) {
      // In an outline this waits until every lesson is built, and falls on
      // the one published last (D8).
      const complete = c.outline.every((l) => l.built)
      if (!this.contestedLabels && complete) {
        const last = this.entries && this.lastPublishedLesson()
        out.error(
          "policies",
          last ? this.md(last) : this.courseFile,
          last ? [] : ["policies"],
          "a contested course labels disagreement with at least one :contested[…]"
        )
      }
      c.course.sources.forEach((s, i) => {
        if (!s.position)
          out.error(
            "policies",
            this.courseFile,
            ["sources", i, "position"],
            "every source of a contested course states its position"
          )
      })
      const positions = new Set(
        c.course.sources
          .map((s) => s.position?.trim().toLowerCase())
          .filter(Boolean)
      )
      if (positions.size < 2)
        out.error(
          "policies",
          this.courseFile,
          ["sources"],
          `a contested course's sources take at least 2 distinct positions (found ${positions.size})`
        )
    }
    for (const p of [
      "health-legal-financial-safety",
      "skill",
      "little-research",
    ] as const)
      if (has(p) && !c.course.policyNote)
        out.error(
          "policies",
          this.courseFile,
          ["policyNote"],
          `the ${p} policy needs a policyNote on the Syllabus`
        )
  }

  // --- Copyright ------------------------------------------------------------

  private copyright() {
    for (const { lesson, brief } of this.c.lessons) {
      const info = this.briefs.get(lesson.id)!
      visit(info.tree, "blockquote", (node) => {
        const { start, end } = node.position ?? {}
        if (start?.offset === undefined || end?.offset === undefined) return
        const text = brief
          .slice(start.offset, end.offset)
          .replace(/^\s*>/gm, " ")
        const words = briefWordCount(text)
        if (words > 40)
          this.out.error(
            "copyright",
            info.file,
            [],
            `${at(node)}a blockquote is at most 40 words (found ${words})`
          )
      })
    }
  }

  // --- In-app outline (v1.2 D4, D6, D7) --------------------------------------

  private outlineRules(entries: NonNullable<Course["lessonOutlines"]>) {
    const { c, out } = this
    const qids = new Set<string>(c.course.keyQuestions.map((q) => q.id))
    const sources = new Set(c.course.sources.map((s) => s.id))

    entries.forEach((entry, i) => {
      const path = ["lessonOutlines", i]
      this.plain({
        file: this.courseFile,
        path: [...path, "title"],
        value: entry.title,
      })
      entry.concepts.forEach((x, j) =>
        this.plain({
          file: this.courseFile,
          path: [...path, "concepts", j, "statement"],
          value: x.statement,
        })
      )
      entry.keyQuestions.forEach((q, j) => {
        if (!qids.has(q))
          out.error(
            "references",
            this.courseFile,
            [...path, "keyQuestions", j],
            `unknown key question ${quote(q)}`
          )
      })
      entry.sources.forEach((s, j) => {
        if (!sources.has(s))
          out.error(
            "references",
            this.courseFile,
            [...path, "sources", j],
            `unknown source ${quote(s)}`
          )
      })
    })

    const modules = new Set<string>()
    c.course.modules.forEach((m, i) => {
      // A module's id names its checkpoint file and its `built.json` entry.
      if (modules.has(m.id))
        out.error(
          "ids",
          this.courseFile,
          ["modules", i, "id"],
          `module ${quote(m.id)} is listed twice`
        )
      modules.add(m.id)
      if (m.lessons.length > 12)
        out.error(
          "shape",
          this.courseFile,
          ["modules", i, "lessons"],
          `a module has at most 12 lessons, one checkpoint exercise each (found ${m.lessons.length})`
        )
    })

    for (const { lesson } of c.lessons) {
      const entry = entries.find((e) => e.id === lesson.id)!
      const file = this.yaml(lesson.id)
      const differs = (path: string, what: string) =>
        out.error(
          "references",
          file,
          [path],
          `${what} must match the outline's entry`
        )
      if (lesson.title !== entry.title) differs("title", "the title")
      const keys = (list: readonly string[]) => [...list].sort().join()
      if (keys(lesson.keyQuestions) !== keys(entry.keyQuestions))
        differs("keyQuestions", "the key questions")
      const concepts = (list: { id: string; statement: string }[]) =>
        JSON.stringify(list.map((x) => [x.id, x.statement]).sort())
      if (concepts(lesson.concepts) !== concepts(entry.concepts))
        differs("concepts", "the concept ids and statements")
      lesson.exercises.forEach((e, i) => {
        if (e.pool === "checkpoint")
          out.error(
            "checkpoints",
            file,
            ["exercises", i, "pool"],
            "an in-app lesson has no checkpoint exercises; checkpoints/ holds them"
          )
      })

      const cited = [...(this.citedByLesson.get(lesson.id) ?? [])]
      if (!cited.some((s) => entry.sources.includes(s)))
        out.error(
          "citations",
          this.md(lesson.id),
          [],
          `a lesson cites at least one source its outline entry names (${entry.sources.join(", ")})`
        )
      for (const s of cited)
        if (!entry.sources.includes(s))
          out.error(
            "citations",
            this.md(lesson.id),
            [],
            `cites ${quote(s)}, which the lesson's outline entry does not name`
          )
    }

    for (const [moduleId, cited] of this.citedByCheckpoint) {
      const named = new Set(
        c.outline
          .filter((l) => l.moduleId === moduleId)
          .flatMap((l) => l.sources)
      )
      for (const s of cited)
        if (!named.has(s))
          out.error(
            "citations",
            this.checkpoint(moduleId),
            [],
            `cites ${quote(s)}, which no lesson of the module names`
          )
    }
  }

  // --- Assets ---------------------------------------------------------------

  private assets() {
    const dir = join(this.c.dir, "assets")
    if (!isDir(dir)) return
    const used = new Set([...this.briefs.values()].flatMap((b) => b.figures))
    for (const name of visible(dir))
      if (name.toLowerCase().endsWith(".svg") && !used.has(name))
        this.out.error(
          "files",
          `${this.base}/assets/${name}`,
          [],
          "stray file: no ::figure uses this asset"
        )
  }

  /**
   * `built.json` names each lesson's figures, because the backup copies
   * those and cannot read a brief (v1.2 D23).
   */
  private listedAssets() {
    if (!this.entries) return
    const { dir, course } = this.c
    for (const [target, listed] of readBuiltTargets(dir, dir, course).assets) {
      const id = target.startsWith("lesson-")
        ? target.slice("lesson-".length)
        : null
      const used = new Set(id ? this.briefs.get(id)?.figures : [])
      const same =
        listed.length === used.size &&
        [...used].every((name) => listed.includes(name))
      if (!same)
        this.out.error(
          "files",
          `${this.base}/built.json`,
          [],
          `${target} lists the assets [${listed.join(", ")}] but uses [${[...used].join(", ")}]`
        )
    }
  }
}

/** The set at `key`, created on first use. */
function setFor(map: Map<string, Set<string>>, key: string): Set<string> {
  let set = map.get(key)
  if (!set) map.set(key, (set = new Set()))
  return set
}

/** Directive placements in a brief. */
function briefInfo(file: string, tree: MdastRoot): BriefInfo {
  const info: BriefInfo = {
    file,
    tree,
    anchors: new Map(),
    analogies: new Map(),
    guesses: new Map(),
    misconceptions: new Map(),
    figures: [],
  }
  const add = (
    map: Map<string, Nodes[]>,
    id: string | null | undefined,
    node: Nodes
  ) => {
    if (id) map.set(id, [...(map.get(id) ?? []), node])
  }
  visit(tree, (node) => {
    if (node.type === "leafDirective") {
      const id = node.attributes?.id
      if (node.name === "anchor") add(info.anchors, id, node)
      if (node.name === "guess") add(info.guesses, id, node)
      if (node.name === "misconception") add(info.misconceptions, id, node)
      if (node.name === "figure" && node.attributes?.src)
        info.figures.push(node.attributes.src)
    }
    if (node.type === "containerDirective" && node.name === "analogy")
      add(info.analogies, node.attributes?.id, node)
  })
  return info
}

const LABEL_NAMES = new Set<string>(["cite", ...CONTENT_LABELS])

function hasCiteOrLabel(node: Nodes): boolean {
  let found = false
  visit(node, "textDirective", (d) => {
    if (LABEL_NAMES.has(d.name)) found = true
  })
  return found
}

/**
 * Body paragraphs and list items without a citation or content label.
 * Analogy blocks are exempt. A list item counts as one block: a citation
 * anywhere in its own paragraphs covers it, and nested lists are checked
 * item by item.
 */
function uncitedBlocks(tree: MdastRoot): Nodes[] {
  const found: Nodes[] = []
  const walk = (node: Nodes) => {
    if (node.type === "containerDirective" && node.name === "analogy") return
    if (node.type === "paragraph") {
      if (!hasCiteOrLabel(node)) found.push(node)
      return
    }
    if (node.type === "listItem") {
      const own = node.children.filter((n) => n.type === "paragraph")
      if (own.length && !own.some(hasCiteOrLabel)) found.push(node)
      for (const child of node.children)
        if (child.type !== "paragraph") walk(child)
      return
    }
    if ("children" in node)
      for (const child of node.children) walk(child as Nodes)
  }
  walk(tree)
  return found
}

/** Blanks the renderer would mark: runs of 3+ underscores in text nodes. */
function countBlanks(markdown: string): number {
  let n = 0
  visit(parseMarkdown(markdown), "text", (node) => {
    n += node.value.match(/_{3,}/g)?.length ?? 0
  })
  return n
}

function plainText(node: Nodes): string {
  let s = ""
  visit(node, (n) => {
    if ("value" in n && typeof n.value === "string") s += n.value
  })
  return s
}

/** Every inline `Md` field of a lesson, with its YAML path. */
export function lessonInlineFields(
  lesson: Lesson,
  file: string
): InlineField[] {
  const f: InlineField[] = []
  const add = (path: Finding["path"], value: string, blank = false) =>
    f.push({ file, path, value, blank })
  const opts = (list: Opt[], path: Finding["path"]) =>
    list.forEach((o, i) => add([...path, i, "text"], o.text))

  add(["whyThisMatters"], lesson.whyThisMatters)
  lesson.concepts.forEach((c, i) =>
    c.recallPrompts.forEach((p, j) => {
      add(["concepts", i, "recallPrompts", j, "prompt"], p.prompt)
      add(["concepts", i, "recallPrompts", j, "answer"], p.answer)
    })
  )
  lesson.guesses.forEach((g, i) => {
    add(["guesses", i, "prompt"], g.prompt)
    opts(g.options, ["guesses", i, "options"])
    add(["guesses", i, "why"], g.why)
  })
  lesson.misconceptions.forEach((m, i) => {
    add(["misconceptions", i, "belief"], m.belief)
    add(["misconceptions", i, "correction"], m.correction)
  })
  lesson.beyond.simplified.forEach((s, i) =>
    add(["beyond", "simplified", i, "text"], s.text)
  )
  lesson.exercises.forEach((e, i) =>
    f.push(...exerciseInlineFields(e, file, ["exercises", i]))
  )
  return f
}

/** Every inline `Md` field of one exercise at `p`. */
export function exerciseInlineFields(
  e: Exercise,
  file: string,
  p: Finding["path"]
): InlineField[] {
  const f: InlineField[] = []
  const add = (path: Finding["path"], value: string, blank = false) =>
    f.push({ file, path, value, blank })
  const opts = (list: Opt[], path: Finding["path"]) =>
    list.forEach((o, i) => add([...path, i, "text"], o.text))
  add([...p, "prompt"], e.prompt, e.type === "fill")
  add([...p, "explanation"], e.explanation)
  if (e.type === "scenario") add([...p, "scenario"], e.scenario)
  if (e.type === "mc" || e.type === "scenario")
    opts(e.options, [...p, "options"])
  if (e.type === "spot") {
    opts(e.sentences, [...p, "sentences"])
    opts(e.fixes, [...p, "fixes"])
  }
  return f
}

/** The fields of one exercise at `p` that the app shows as plain text. */
export function exercisePlainFields(
  e: Exercise,
  file: string,
  p: Finding["path"]
): PlainField[] {
  if (e.type !== "short") return []
  return [
    { file, path: [...p, "sample"], value: e.sample },
    ...e.checklist.map((value, j) => ({
      file,
      path: [...p, "checklist", j],
      value,
    })),
  ]
}

/**
 * A `$…$` span as Pandoc reads one: no space just inside either dollar, and
 * no digit right after the closing one. So "$x$" and "$n + 1$" are math, while
 * "$5 to $10" and "$5-$10" are prices.
 */
const MATH_SPAN = /\$(?:\S|\S[^$\n]*?\S)\$(?!\d)/

/**
 * Markup that an author is likely to have meant as Markdown, in a field the
 * app shows as plain text: a citation or label directive, `$…$` math, an
 * escaped dollar, or (unless `codeSpans` is false) a backtick code span. A
 * lone dollar ("costs $5") is fine.
 */
export function plainTextMarkup(
  value: string,
  { codeSpans = true }: { codeSpans?: boolean } = {}
): string | null {
  const directive = value.match(/:(cite|general|uncertain|contested)\[/)
  if (directive) return `the directive ${quote(`:${directive[1]}[…]`)}`
  const math = value.match(MATH_SPAN)
  if (math) return `the math ${quote(math[0])}`
  if (value.includes("\\$"))
    return `the escaped dollar "\\$" (plain text needs no escape)`
  const code = codeSpans && value.match(/`[^`\n]+`/)
  if (code) return `the code span ${quote(code[0])}`
  return null
}

/**
 * A field the app shows as plain text. Source titles keep backticks, because
 * they reproduce the source's own title.
 */
type PlainField = InlineField & { codeSpans?: boolean }

/** Fields of a course that the app shows as plain text, with their YAML paths. */
export function coursePlainFields(course: Course, file: string): PlainField[] {
  const f: PlainField[] = [
    { file, path: ["title"], value: course.title },
    { file, path: ["coverLabel"], value: course.coverLabel },
  ]
  course.keyQuestions.forEach((q, i) =>
    f.push({ file, path: ["keyQuestions", i, "text"], value: q.text })
  )
  course.modules.forEach((m, i) =>
    f.push({ file, path: ["modules", i, "title"], value: m.title })
  )
  course.sources.forEach((s, i) => {
    f.push({ file, path: ["sources", i, "group"], value: s.group })
    f.push({
      file,
      path: ["sources", i, "title"],
      value: s.title,
      codeSpans: false,
    })
    f.push({ file, path: ["sources", i, "publisher"], value: s.publisher })
    if (s.position)
      f.push({ file, path: ["sources", i, "position"], value: s.position })
  })
  return f
}

/** Fields of a lesson that the app shows as plain text, with their YAML paths. */
export function lessonPlainFields(lesson: Lesson, file: string): PlainField[] {
  const f: PlainField[] = []
  const add = (path: Finding["path"], value: string) =>
    f.push({ file, path, value })
  const links = (
    list: Lesson["beyond"]["simplified"][number]["links"],
    path: Finding["path"]
  ) =>
    list.forEach((l, i) => {
      add([...path, i, "title"], l.title)
      add([...path, i, "adds"], l.adds)
    })

  add(["title"], lesson.title)
  if (lesson.hook) add(["hook", "text"], lesson.hook.text)
  lesson.concepts.forEach((c, i) =>
    add(["concepts", i, "statement"], c.statement)
  )
  lesson.beyond.simplified.forEach((s, i) =>
    links(s.links, ["beyond", "simplified", i, "links"])
  )
  lesson.beyond.notCovered.forEach((n, i) => {
    add(["beyond", "notCovered", i, "topic"], n.topic)
    add(["beyond", "notCovered", i, "why"], n.why)
    links(n.links, ["beyond", "notCovered", i, "links"])
  })
  lesson.exercises.forEach((e, i) =>
    f.push(...exercisePlainFields(e, file, ["exercises", i]))
  )
  return f
}

// ---------------------------------------------------------------------------
// Publish checks (§11.3)

function checkAudit(
  c: LoadedCourse,
  v: CourseChecks,
  root: string,
  base: string,
  out: Findings
) {
  if (!v.entries) {
    const cited = c.lessons.map(
      ({ lesson }) =>
        [lesson.id, v.citedByLesson.get(lesson.id) ?? new Set()] as const
    )
    checkAuditFolder(c, root, base, AUDIT_DIR, out, {
      lessons: new Set(c.lessonsById.keys()),
      cited,
      exercises: v.exercises,
    })
    return
  }
  // An in-app course has a folder for each built target (v1.2 D10).
  const only = (ids: Iterable<Exercise>) =>
    new Map([...ids].map((e) => [e.id, v.exercises.get(e.id)!]))
  for (const { lesson } of c.lessons)
    checkAuditFolder(c, root, base, `${AUDIT_DIR}/lesson-${lesson.id}`, out, {
      lessons: new Set([lesson.id]),
      cited: [[lesson.id, v.citedByLesson.get(lesson.id) ?? new Set()]],
      exercises: only(lesson.exercises),
    })
  for (const [moduleId, exercises] of c.checkpoints) {
    // A claim names a lesson that an exercise citing the source is on.
    const lessonOf = new Map(
      c.outline.flatMap((l) => l.concepts.map((x) => [x.id, l.id] as const))
    )
    const on = new Map<string, Set<string>>()
    exercises.forEach((e, i) => {
      for (const f of exerciseInlineFields(e, "", ["exercises", i]))
        visit(parseMarkdown(f.value), "textDirective", (node) => {
          if (node.name !== "cite") return
          for (const source of plainText(node).split(",")) {
            const set = setFor(on, source.trim())
            for (const id of e.concepts) set.add(lessonOf.get(id) ?? "")
          }
        })
    })
    checkAuditFolder(
      c,
      root,
      base,
      `${AUDIT_DIR}/checkpoint-${moduleId}`,
      out,
      {
        lessons: new Set(
          c.course.modules.find((m) => m.id === moduleId)!.lessons
        ),
        cited: [[null, v.citedByCheckpoint.get(moduleId) ?? new Set()]],
        on,
        exercises: only(exercises),
      }
    )
  }
}

/** What one audit folder has to cover. */
type AuditScope = {
  /** Lessons a claim may name. */
  lessons: ReadonlySet<string>
  /** Sources that need a claim, by lesson (null for any of `lessons`). */
  cited: (readonly [string | null, ReadonlySet<string>])[]
  /** For a checkpoint: source → the lessons a claim on it may name. */
  on?: ReadonlyMap<string, ReadonlySet<string>>
  /** Exercises the blind solve answers for. */
  exercises: ReadonlyMap<string, ExerciseInfo>
}

function checkAuditFolder(
  c: LoadedCourse,
  root: string,
  base: string,
  folder: string,
  out: Findings,
  scope: AuditScope
) {
  const dir = join(c.dir, folder)
  const read = <S extends z.ZodType>(
    schema: S,
    name: string
  ): z.infer<S> | null => {
    const file = join(dir, name)
    if (!existsSync(file)) {
      out.error(
        "audit",
        `${base}/${folder}/${name}`,
        [],
        "file not found: the check stage writes it (§11.3)"
      )
      return null
    }
    try {
      return parseContentFile(schema, root, file, "yaml")
    } catch (error) {
      if (!(error instanceof ContentError)) throw error
      for (const i of error.issues)
        out.error("audit", error.file, i.path, i.message)
      return null
    }
  }
  const path = (name: string) => `${base}/${folder}/${name}`

  const claims = read(ClaimsAudit, AUDIT_FILES.claims)
  if (claims) checkClaims(c, scope, claims, path(AUDIT_FILES.claims), out)
  const solve = read(BlindSolveAudit, AUDIT_FILES.blindSolve)
  if (solve)
    checkBlindSolve(scope.exercises, solve, path(AUDIT_FILES.blindSolve), out)
  const review = read(ReviewAudit, AUDIT_FILES.review)
  if (review) checkReview(review, path(AUDIT_FILES.review), out)

  if (!isDir(dir)) return
  for (const name of visible(dir)) {
    if (!/^errors-.+\.yaml$/.test(name)) continue
    read(ErrorsAudit, name)?.errors.forEach((e, i) => {
      if (!c.outline.some((l) => l.id === e.lesson))
        out.error(
          "audit",
          path(name),
          ["errors", i, "lesson"],
          `unknown lesson ${quote(e.lesson)}`
        )
    })
  }
}

function checkClaims(
  c: LoadedCourse,
  scope: AuditScope,
  audit: ClaimsAudit,
  file: string,
  out: Findings
) {
  const covered = new Map<string | null, Set<string>>()
  audit.claims.forEach((entry, i) => {
    if (!scope.lessons.has(entry.lesson))
      out.error(
        "audit",
        file,
        ["claims", i, "lesson"],
        `unknown lesson ${quote(entry.lesson)}`
      )
    const on = scope.on?.get(entry.source)
    if (scope.lessons.has(entry.lesson) && on && !on.has(entry.lesson))
      out.error(
        "audit",
        file,
        ["claims", i, "lesson"],
        `no exercise on ${quote(entry.lesson)} cites ${quote(entry.source)}`
      )
    if (!c.sourceNumbers.has(entry.source))
      out.error(
        "audit",
        file,
        ["claims", i, "source"],
        `unknown source ${quote(entry.source)}`
      )
    for (const key of [entry.lesson, null]) {
      const set = covered.get(key) ?? new Set()
      covered.set(key, set.add(entry.source))
    }
  })
  for (const [lesson, sources] of scope.cited)
    for (const source of sources)
      if (c.sourceNumbers.has(source) && !covered.get(lesson)?.has(source))
        out.error(
          "audit",
          file,
          ["claims"],
          `no claim checks ${quote(source)}, which ${lesson ?? "the checkpoint"} cites`
        )
}

function checkBlindSolve(
  exercises: ReadonlyMap<string, ExerciseInfo>,
  audit: BlindSolveAudit,
  file: string,
  out: Findings
) {
  const seen = new Set<string>()
  audit.exercises.forEach((entry, i) => {
    const path = ["exercises", i]
    const x = exercises.get(entry.exercise)
    if (!x) {
      out.error(
        "audit",
        file,
        [...path, "exercise"],
        `unknown exercise ${quote(entry.exercise)}`
      )
      return
    }
    if (seen.has(entry.exercise)) {
      out.error(
        "audit",
        file,
        [...path, "exercise"],
        `${quote(entry.exercise)} has more than one entry`
      )
      return
    }
    seen.add(entry.exercise)
    const e = x.exercise
    // Published unresolved: whatever the solver said, it is not scored.
    if (e.unresolved) return
    if (e.type === "short") {
      out.error(
        "audit",
        file,
        [...path, "exercise"],
        `${quote(e.id)} is a short answer, which is not automatically marked`
      )
      return
    }
    if (e.type === "fill") {
      if (!("answer" in entry)) {
        out.error(
          "audit",
          file,
          path,
          `fill-in ${quote(e.id)} needs the solver's own answer`
        )
        return
      }
      const accepted = new Set(e.accepted.map(normalizeAnswer))
      if (!accepted.has(normalizeAnswer(entry.answer)))
        out.error(
          "audit",
          file,
          [...path, "answer"],
          `the solver's answer ${quote(entry.answer)} is not accepted by ${quote(e.id)}`
        )
      return
    }
    if (!("options" in entry)) {
      out.error(
        "audit",
        file,
        path,
        `${quote(e.id)} needs a verdict on every option`
      )
      return
    }
    const groups: { label: string; list: Opt[]; key: string }[] =
      e.type === "spot"
        ? [
            { label: "sentence", list: e.sentences, key: e.faulty },
            { label: "fix", list: e.fixes, key: e.correctFix },
          ]
        : [{ label: "option", list: e.options, key: e.correct }]
    const verdicts = new Map<string, string>()
    const known = new Set(groups.flatMap((g) => g.list.map((o) => o.id)))
    entry.options.forEach((o, j) => {
      if (!known.has(o.option))
        out.error(
          "audit",
          file,
          [...path, "options", j, "option"],
          `${quote(o.option)} is not an option of ${quote(e.id)}`
        )
      else if (verdicts.has(o.option))
        out.error(
          "audit",
          file,
          [...path, "options", j, "option"],
          `${quote(o.option)} has two verdicts`
        )
      verdicts.set(o.option, o.verdict)
    })
    for (const g of groups) {
      const missing = g.list.filter((o) => !verdicts.has(o.id))
      for (const o of missing)
        out.error(
          "audit",
          file,
          [...path, "options"],
          `no verdict on ${g.label} ${quote(o.id)}`
        )
      if (missing.length) continue
      const defensible = g.list
        .filter((o) => verdicts.get(o.id) === "defensible")
        .map((o) => o.id)
      if (defensible.length !== 1)
        out.error(
          "audit",
          file,
          [...path, "options"],
          `${quote(e.id)} has ${defensible.length} defensible ${g.label}s; exactly one must be`
        )
      else if (defensible[0] !== g.key)
        out.error(
          "audit",
          file,
          [...path, "options"],
          `the solver defends ${quote(defensible[0])}, but the key of ${quote(e.id)} is ${quote(g.key)}`
        )
    }
  })
  for (const [id, { exercise }] of exercises)
    if (exercise.type !== "short" && !exercise.unresolved && !seen.has(id))
      out.error(
        "audit",
        file,
        ["exercises"],
        `no entry for exercise ${quote(id)}`
      )
}

function checkReview(audit: ReviewAudit, file: string, out: Findings) {
  audit.findings.forEach((f, i) => {
    if (!f.resolution && !f.open)
      out.error(
        "audit",
        file,
        ["findings", i, "resolution"],
        "every finding needs a resolution"
      )
  })
  for (const area of REVIEW_AREAS)
    if (!audit.findings.some((f) => f.area === area))
      out.error(
        "audit",
        file,
        ["findings"],
        `no finding covers ${area}; record one even when nothing needed fixing`
      )
}

// ---------------------------------------------------------------------------
// Online (`--online`; never in CI)

export type UrlFetch = (
  url: string,
  init: { method: string; signal: AbortSignal; redirect: "follow" }
) => Promise<{ status: number; body?: { cancel(): Promise<void> } | null }>

/**
 * Every URL a course shows: sources, Go deeper links, and Markdown links in
 * briefs and inline fields, with where each is.
 */
export function courseUrls(c: LoadedCourse): (Where & { url: string })[] {
  const base = `courses/${c.id}`
  const courseFile = `${base}/course.yaml`
  const urls: (Where & { url: string })[] = c.course.sources.map((s, i) => ({
    url: s.url,
    file: courseFile,
    path: ["sources", i, "url"],
  }))
  const markdownLinks = (markdown: string, where: Where) =>
    visit(parseMarkdown(markdown), (node) => {
      if (
        (node.type === "link" || node.type === "definition") &&
        /^https?:\/\//i.test(node.url)
      )
        urls.push({ url: node.url, ...where })
    })

  markdownLinks(c.course.outOfScope, { file: courseFile, path: ["outOfScope"] })
  if (c.course.policyNote)
    markdownLinks(c.course.policyNote, {
      file: courseFile,
      path: ["policyNote"],
    })
  for (const { lesson, brief } of c.lessons) {
    const file = `${base}/lessons/${lesson.id}.yaml`
    for (const kind of ["simplified", "notCovered"] as const)
      lesson.beyond[kind].forEach((entry, i) =>
        entry.links.forEach((link, j) =>
          urls.push({
            url: link.url,
            file,
            path: ["beyond", kind, i, "links", j, "url"],
          })
        )
      )
    markdownLinks(brief, { file: `${base}/lessons/${lesson.id}.md`, path: [] })
    for (const f of lessonInlineFields(lesson, file))
      markdownLinks(f.value, { file: f.file, path: f.path })
  }
  if (c.course.lessonOutlines)
    for (const [moduleId, exercises] of c.checkpoints)
      exercises.forEach((e, i) => {
        const file = `${base}/checkpoints/${moduleId}.yaml`
        for (const f of exerciseInlineFields(e, file, ["exercises", i]))
          markdownLinks(f.value, { file: f.file, path: f.path })
      })
  return urls
}

/**
 * Checks that every URL answers 2xx: HEAD first, then GET when HEAD is
 * refused or fails. Response bodies are discarded, not downloaded.
 */
export async function checkUrls(
  c: LoadedCourse,
  fetchUrl: UrlFetch = fetch as unknown as UrlFetch,
  { timeoutMs = 15_000, concurrency = 4 } = {}
): Promise<Finding[]> {
  const findings: Finding[] = []
  const status = async (url: string, method: string) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchUrl(url, {
        method,
        signal: controller.signal,
        redirect: "follow",
      })
      await res.body?.cancel().catch(() => {})
      return res.status
    } finally {
      clearTimeout(timer)
    }
  }
  const describe = (error: unknown) =>
    `did not answer (${error instanceof Error ? error.message : String(error)})`
  const answer = async (url: string): Promise<string | null> => {
    let s: number | null = null
    try {
      s = await status(url, "HEAD")
    } catch {
      // Some servers drop HEAD; GET decides.
    }
    if (s === null || s < 200 || s >= 300)
      try {
        s = await status(url, "GET")
      } catch (error) {
        return describe(error)
      }
    return s >= 200 && s < 300 ? null : `answered ${s}`
  }
  // A few requests at a time, so a host that many links share does not
  // rate-limit valid links into failures.
  const urls = courseUrls(c)
  const unique = [...new Set(urls.map((u) => u.url))]
  const results = new Map<string, string | null>()
  let next = 0
  const worker = async () => {
    while (next < unique.length) {
      const url = unique[next++]
      results.set(url, await answer(url))
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, unique.length) }, worker)
  )
  const answers = urls.map((u) => results.get(u.url) ?? null)
  urls.forEach((u, i) => {
    if (answers[i])
      findings.push({
        level: "error",
        rule: "online",
        file: u.file,
        path: u.path,
        message: `${u.url} ${answers[i]}`,
      })
  })
  return findings
}
