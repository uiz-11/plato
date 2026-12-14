// Reads course folders from the content roots (§5.1). Read-only. The catalog
// has two roots (v1.1 plan, In-app publication): the deployed root, which
// changes only on deploy, and the built root on the persistent volume, where
// the app publishes the courses it builds. In production deployed results are
// memoized for the life of the process; the built manifest is re-read when
// its file changes, and a published course folder never changes. Elsewhere
// every call reads the files, so the pipeline's edit-and-check loop sees the
// current content (§5.4).
//
// No `server-only` here: the validator and other scripts load courses in plain
// Node (§5.5).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"

import { isScalar, parseDocument, visit, YAMLError } from "yaml"
import type { z } from "zod"

import { testHooksEnabled } from "@/lib/test-hooks"

import {
  courseLengthSeconds,
  formatCourseLength,
  lessonCount,
  lessonEstimateSeconds,
  readMinutes,
  sourceNumbers,
} from "./derive"
import { type Correction, readCorrections } from "./corrections"
import { hasIdSuffix } from "./ids"
import { clearMemo, memo } from "./memo"
import {
  BuiltList,
  CheckpointFile,
  CourseFile,
  Lesson,
  PublishedManifest,
  type Course,
  type Exercise,
  type LessonOutline,
  type PublishedEntry,
} from "./schema"

export type ContentIssue = { path: (string | number)[]; message: string }

/** A content file that is missing, unreadable or fails the schema. */
export class ContentError extends Error {
  constructor(
    /** The file, relative to the content root when it is inside it. */
    readonly file: string,
    readonly issues: ContentIssue[]
  ) {
    super(
      issues
        .map(
          (i) =>
            `${file}${i.path.length ? `: ${formatPath(i.path)}` : ""}: ${i.message}`
        )
        .join("\n")
    )
    this.name = "ContentError"
  }
}

export function formatPath(path: (string | number)[]): string {
  return path
    .map((p, i) => (typeof p === "number" ? `[${p}]` : i ? `.${p}` : p))
    .join("")
}

export type LoadedLesson = {
  lesson: Lesson
  /** The brief's Markdown source. */
  brief: string
  moduleId: string
  readMinutes: number
}

/** A lesson of the syllabus, built or not (v1.2 D5). */
export type OutlineLesson = LessonOutline & {
  moduleId: string
  built: boolean
}

/** Which content root a course comes from. */
export type CatalogOrigin = "deployed" | "built"

export type LoadedCourse = {
  id: string
  /** The deployed root (v1 workflow) or the built root (in-app publication). */
  origin: CatalogOrigin
  /** The course folder, as an absolute path. Figures load from its `assets/`. */
  dir: string
  course: Course
  /** Every built lesson, in syllabus order. */
  lessons: LoadedLesson[]
  lessonsById: ReadonlyMap<string, LoadedLesson>
  /** Every lesson. A v1 course names no sources per lesson. */
  outline: OutlineLesson[]
  /** Module id → its checkpoint's exercises, for built checkpoints. */
  checkpoints: ReadonlyMap<string, Exercise[]>
  /** The manifest entry, or null for a draft (§5.1). */
  published: PublishedEntry | null
  /** Source id → its citation number (§9.4). */
  sourceNumbers: ReadonlyMap<string, number>
  /**
   * The corrections to built lessons (v1.5 D11, D25): those whose target the
   * built manifest lists, in the file's order. None for a deployed course.
   */
  corrections: readonly Correction[]
  lessonCount: number
  lengthSeconds: number
  /** "~40 min", "~4.5 hrs" */
  lengthLabel: string
}

export type LoadOptions = {
  /**
   * One content root on its own. Defaults to the whole catalog: the published
   * courses of `contentRoot()`, then those of `builtContentRoot()`, then the
   * deployed root's drafts.
   */
  root?: string
  /** Include folders missing from `published.json`. Defaults to test hooks (§10.1). */
  includeDrafts?: boolean
}

/** `PLATO_CONTENT_DIR` as an absolute path, defaulting to `<app root>/content`. */
export function contentRoot(
  env: Record<string, string | undefined> = process.env
): string {
  const dir = env.PLATO_CONTENT_DIR
  return dir ? resolve(dir) : join(process.cwd(), "content")
}

/**
 * `PLATO_BUILT_DIR` as an absolute path: the root the app publishes built
 * courses into. Defaults to `built/` beside the database, so it shares the
 * database's persistent volume. In production a set value must be absolute.
 */
export function builtContentRoot(
  env: Record<string, string | undefined> = process.env
): string {
  const dir = env.PLATO_BUILT_DIR
  if (dir) {
    // As for PLATO_DB_PATH: the standalone server runs inside the build
    // output, so a relative path would land off the persistent volume.
    if (env.NODE_ENV === "production" && !isAbsolute(dir))
      throw new Error(`PLATO_BUILT_DIR must be an absolute path, got "${dir}"`)
    return resolve(dir)
  }
  return join(dirname(resolve(env.PLATO_DB_PATH || "plato.db")), "built")
}

/** Drops memoized content. For tests. */
export function clearContentCache(): void {
  clearMemo()
  builtCache.clear()
  warned.clear()
}

// ---------------------------------------------------------------------------
// Files

export function displayPath(root: string, file: string): string {
  const rel = relative(root, file)
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : file
}

function readText(root: string, file: string): string {
  try {
    return readFileSync(file, "utf8")
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
    throw new ContentError(displayPath(root, file), [
      { path: [], message: missing ? "file not found" : String(error) },
    ])
  }
}

/**
 * YAML 1.2 core schema, except that plain numbers and booleans keep their
 * source text. The schema has almost only string fields, and authors write
 * `date: 2024` or `accepted: [1.50]` unquoted; converting those to numbers
 * would reject them or lose text ("007" → 7). The few number fields accept
 * numeric strings (`schema.ts`).
 */
function parseContentYaml(text: string): unknown {
  const doc = parseDocument(text)
  if (doc.errors.length) throw doc.errors[0]
  visit(doc, {
    Scalar(_key, node) {
      if (
        isScalar(node) &&
        node.type === "PLAIN" &&
        (typeof node.value === "number" || typeof node.value === "boolean") &&
        node.source !== undefined
      )
        node.value = node.source
    },
  })
  return doc.toJS()
}

/** YAML error codes that unquoted prose causes, such as a ": " or a leading quote. */
const PROSE_ERROR_CODES = new Set([
  "BLOCK_AS_IMPLICIT_KEY",
  "MULTILINE_IMPLICIT_KEY",
  "UNEXPECTED_TOKEN",
])

/** Appended to the YAML syntax errors that unquoted prose causes. */
export const YAML_HINT =
  '\nHint: prose that contains ": " or " #", or starts with a quote, [, {, *, & or !, must be a block scalar (|-) or quoted.'

/**
 * Appended when a key has spaces in it: in `{ id: x, text: a, b }` the
 * unquoted comma ends the text, and "b" becomes a key.
 */
export const FLOW_COMMA_HINT =
  ". A key with spaces usually means an unquoted comma inside a { … } mapping: quote the text, or write the mapping one key per line."

/** Whether `key` follows a comma on a line with a `{ … }` flow mapping. */
function inFlowMapping(text: string, key: string): boolean {
  return text
    .split("\n")
    .some((line) => line.includes("{") && line.includes(`, ${key}`))
}

/**
 * Reads, parses and schema-checks one content file. Throws a `ContentError`
 * naming the file (relative to `root` when inside it). Exported for the
 * validator, which also parses the audit files (§11.3).
 */
export function parseContentFile<S extends z.ZodType>(
  schema: S,
  root: string,
  file: string,
  format: "yaml" | "json"
): z.infer<S> {
  const name = displayPath(root, file)
  const text = readText(root, file)
  let data: unknown
  try {
    data = format === "yaml" ? parseContentYaml(text) : JSON.parse(text)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const prose =
      error instanceof YAMLError && PROSE_ERROR_CODES.has(error.code)
    throw new ContentError(name, [
      { path: [], message: prose ? `${message}${YAML_HINT}` : message },
    ])
  }
  const result = schema.safeParse(data)
  if (!result.success)
    throw new ContentError(
      name,
      result.error.issues.map((i) => ({
        path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
        message:
          format === "yaml" &&
          i.code === "unrecognized_keys" &&
          i.keys.some((k) => /\s/.test(k) && inFlowMapping(text, k))
            ? `${i.message}${FLOW_COMMA_HINT}`
            : i.message,
      }))
    )
  return result.data
}

// ---------------------------------------------------------------------------
// Manifests

export function readPublished(
  root: string = contentRoot(),
  memoize = true
): PublishedEntry[] {
  const read = () => {
    const manifest = parseContentFile(
      PublishedManifest,
      root,
      join(root, "published.json"),
      "json"
    )
    const seen = new Set<string>()
    manifest.courses.forEach((entry, i) => {
      if (seen.has(entry.id))
        throw new ContentError("published.json", [
          {
            path: ["courses", i, "id"],
            message: `"${entry.id}" is listed twice`,
          },
        ])
      seen.add(entry.id)
    })
    return manifest.courses
  }
  return memoize ? memo(`published\0${root}`, read) : read()
}

/**
 * The built root's manifest: the visibility boundary for in-app publication.
 * A course is in the catalog once its entry commits here. A fresh volume has
 * no manifest yet, which is an empty catalog. A manifest that does not parse
 * is logged and treated as empty; an entry whose id has no random suffix
 * (`ids.ts`) is logged and left out.
 */
export function readBuiltPublished(
  root: string = builtContentRoot()
): PublishedEntry[] {
  const file = join(root, "published.json")
  let stamp: string
  try {
    const st = statSync(file)
    stamp = `${st.mtimeMs}\0${st.size}\0${st.ino}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
  // Publication replaces the manifest while the process runs, so the cache
  // holds one version per root and re-reads when the file's stamp changes.
  const production = process.env.NODE_ENV === "production"
  const cached = builtCache.get(root)
  if (production && cached?.stamp === stamp) return cached.entries
  let manifest: PublishedEntry[]
  try {
    manifest = readPublished(root, false)
  } catch (error) {
    // The file is on a writable volume: a bad restore or a partial write
    // must not take the deployed courses down with it.
    if (!(error instanceof ContentError)) throw error
    warnOnce(
      `built-manifest\0${root}\0${stamp}`,
      `Skipping every built course: ${error.message}`
    )
    return []
  }
  const entries = manifest.filter((entry) => {
    if (hasIdSuffix(entry.id)) return true
    warnOnce(
      `built-suffix\0${root}\0${entry.id}`,
      `Skipping built course "${entry.id}": its id has no random suffix.`
    )
    return false
  })
  if (production) builtCache.set(root, { stamp, entries })
  return entries
}

const builtCacheHolder = globalThis as {
  __platoBuiltCache?: Map<string, { stamp: string; entries: PublishedEntry[] }>
}
const builtCache = (builtCacheHolder.__platoBuiltCache ??= new Map())

/**
 * The built root's entries that are in the catalog: those whose course loads,
 * less any id the deployed root also publishes. Random suffixes make a shared
 * id vanishingly unlikely and the app checks before it publishes; if it
 * happens anyway, the deployed course wins. A course folder that is missing
 * or broken, say after a partial restore, is left out too. Each is logged
 * once rather than breaking every page that lists courses, and `listCourses`,
 * `getCourse` and `catalogPublished` agree on the result.
 */
function builtCatalogEntries(
  roots: CatalogRoots,
  only?: string
): PublishedEntry[] {
  const deployed = new Set(readPublished(roots.deployed).map((e) => e.id))
  return readBuiltPublished(roots.built).filter((entry) => {
    if (only !== undefined && entry.id !== only) return false
    if (deployed.has(entry.id)) {
      warnOnce(
        `built\0${roots.built}\0${entry.id}`,
        `Skipping built course "${entry.id}": a deployed course has the same id.`
      )
      return false
    }
    try {
      loadById(roots.built, entry.id, entry, "built")
      return true
    } catch (error) {
      if (!(error instanceof ContentError)) throw error
      warnOnce(
        `built\0${roots.built}\0${entry.id}\0${error.message}`,
        `Skipping built course "${entry.id}":\n${error.message}`
      )
      return false
    }
  })
}

/** Every published entry in the catalog: the deployed manifest, then the built one. */
export function catalogPublished(
  roots: CatalogRoots = catalogRoots()
): PublishedEntry[] {
  return [...readPublished(roots.deployed), ...builtCatalogEntries(roots)]
}

export interface CatalogRoots {
  deployed: string
  built: string
}

export function catalogRoots(
  env: Record<string, string | undefined> = process.env
): CatalogRoots {
  return { deployed: contentRoot(env), built: builtContentRoot(env) }
}

// ---------------------------------------------------------------------------
// Courses

export type BuiltTargets = {
  lessons: ReadonlySet<string>
  checkpoints: ReadonlySet<string>
  /** `<kind>-<id>` of every target, in publication order. */
  order: readonly string[]
  /** `<kind>-<id>` to the figures its entry lists (D23). */
  assets: ReadonlyMap<string, readonly string[]>
}

/**
 * `built.json` of an in-app course: its outline lessons and modules, each at
 * most once (D2, D9).
 */
export function readBuiltTargets(
  root: string,
  dir: string,
  course: Course
): BuiltTargets {
  const file = join(dir, "built.json")
  const { built } = parseContentFile(BuiltList, root, file, "json")
  const known = {
    lesson: new Set(course.modules.flatMap((m) => m.lessons)),
    checkpoint: new Set(course.modules.map((m) => m.id)),
  }
  const targets = { lesson: new Set<string>(), checkpoint: new Set<string>() }
  built.forEach(({ kind, id }, i) => {
    const problem = !known[kind].has(id)
      ? `the outline has no ${kind === "lesson" ? "lesson" : "module"} "${id}"`
      : targets[kind].has(id)
        ? `${kind} "${id}" is listed twice`
        : null
    if (problem)
      throw new ContentError(displayPath(root, file), [
        { path: ["built", i, "id"], message: problem },
      ])
    targets[kind].add(id)
  })
  return {
    lessons: targets.lesson,
    checkpoints: targets.checkpoint,
    order: built.map((t) => `${t.kind}-${t.id}`),
    assets: new Map(built.map((t) => [`${t.kind}-${t.id}`, t.assets ?? []])),
  }
}

/** The outline lists the modules' lessons, in order, and no exercises (D3). */
function checkOutlineShape(
  root: string,
  dir: string,
  course: Course,
  outline: LessonOutline[]
): void {
  const issues: ContentIssue[] = []
  const lessons = course.modules.flatMap((m) => m.lessons)
  if (lessons.join() !== outline.map((o) => o.id).join())
    issues.push({
      path: ["lessonOutlines"],
      message: "must list the modules' lessons, each once and in order",
    })
  course.modules.forEach((m, i) => {
    if (m.checkpoint.length)
      issues.push({
        path: ["modules", i, "checkpoint"],
        message: "must be [] in an outline; checkpoints/ holds its exercises",
      })
  })
  if (issues.length)
    throw new ContentError(displayPath(root, join(dir, "course.yaml")), issues)
}

/**
 * Parses one course folder: `course.yaml`, and the `.yaml` and `.md` files of
 * every lesson its modules list. An in-app course also has `built.json`, and
 * only the lessons and checkpoints it lists are read (v1.2 D5). Checks only
 * what loading needs (the schema, ids matching their file names, and the
 * outline's shape); the validator checks the rest (§5.5).
 */
export function loadCourseDir(
  dir: string,
  published: PublishedEntry | null = null,
  root: string = resolve(dir, "../.."),
  origin: CatalogOrigin = "deployed"
): LoadedCourse {
  const folderId = dir.split(/[\\/]/).filter(Boolean).at(-1)!
  const course: Course = parseContentFile(
    CourseFile,
    root,
    join(dir, "course.yaml"),
    "yaml"
  )
  if (course.id !== folderId)
    throw new ContentError(displayPath(root, join(dir, "course.yaml")), [
      {
        path: ["id"],
        message: `"${course.id}" does not match the folder "${folderId}"`,
      },
    ])

  const entries = course.lessonOutlines
  if (entries) checkOutlineShape(root, dir, course, entries)
  // Read first: a file the list does not name is never opened.
  const built = entries ? readBuiltTargets(root, dir, course) : null

  const named = <T extends { id: string }>(
    schema: z.ZodType<T>,
    file: string,
    id: string
  ): T => {
    const value = parseContentFile(schema, root, file, "yaml")
    if (value.id !== id)
      throw new ContentError(displayPath(root, file), [
        {
          path: ["id"],
          message: `"${value.id}" does not match the file name "${id}"`,
        },
      ])
    return value
  }

  const corrections = built ? readCorrections(dir, new Set(built.order)) : []
  const lessons: LoadedLesson[] = []
  const seen = new Set<string>()
  for (const [m, mod] of course.modules.entries()) {
    for (const [i, lessonId] of mod.lessons.entries()) {
      if (seen.has(lessonId))
        throw new ContentError(displayPath(root, join(dir, "course.yaml")), [
          {
            path: ["modules", m, "lessons", i],
            message: `lesson "${lessonId}" is listed more than once`,
          },
        ])
      seen.add(lessonId)
      if (built && !built.lessons.has(lessonId)) continue
      const lesson = named(
        Lesson,
        join(dir, "lessons", `${lessonId}.yaml`),
        lessonId
      )
      const brief = readText(root, join(dir, "lessons", `${lessonId}.md`))
      flagAffected(lesson, corrections)
      lessons.push({
        lesson,
        brief,
        moduleId: mod.id,
        readMinutes: readMinutes(brief),
      })
    }
  }

  const checkpoints = new Map<string, Exercise[]>()
  if (built) {
    for (const mod of course.modules) {
      if (!built.checkpoints.has(mod.id)) continue
      const { exercises } = named(
        CheckpointFile,
        join(dir, "checkpoints", `${mod.id}.yaml`),
        mod.id
      )
      checkpoints.set(mod.id, exercises)
      mod.checkpoint = exercises.map((e) => e.id)
    }
  } else {
    const byId = new Map(
      lessons.flatMap((l) => l.lesson.exercises).map((e) => [e.id, e])
    )
    for (const mod of course.modules)
      checkpoints.set(
        mod.id,
        mod.checkpoint.flatMap((id) => byId.get(id) ?? [])
      )
  }

  const lessonsById = new Map(lessons.map((l) => [l.lesson.id, l]))
  const outline: OutlineLesson[] = entries
    ? entries.map((entry) => ({
        ...entry,
        moduleId: course.modules.find((m) => m.lessons.includes(entry.id))!.id,
        built: lessonsById.has(entry.id),
      }))
    : lessons.map(({ lesson, moduleId, readMinutes }, i) => ({
        id: lesson.id,
        title: lesson.title,
        minutes: Math.ceil(
          lessonEstimateSeconds(lesson, readMinutes, {
            previous: lessons[i - 1]?.lesson ?? null,
          }) / 60
        ),
        keyQuestions: lesson.keyQuestions,
        concepts: lesson.concepts.map(({ id, statement }) => ({
          id,
          statement,
        })),
        sources: [],
        moduleId,
        built: true,
      }))

  // An in-app course's length is its plan, so publishing does not move it.
  const lengthSeconds = entries
    ? Math.round(entries.reduce((sum, e) => sum + e.minutes, 0) * 60)
    : courseLengthSeconds(course, lessons)
  return {
    id: course.id,
    origin,
    dir: resolve(dir),
    course,
    lessons,
    lessonsById,
    outline,
    checkpoints,
    published,
    sourceNumbers: sourceNumbers(course),
    corrections,
    lessonCount: lessonCount(course),
    lengthSeconds,
    lengthLabel: formatCourseLength(lengthSeconds),
  }
}

/**
 * Sets `affectedAt` on each exercise of `lesson` that a correction names: the
 * earliest `at` of those (v1.5 D31). A checkpoint's exercises are never
 * flagged (D34).
 */
function flagAffected(lesson: Lesson, corrections: readonly Correction[]) {
  // Never authored: a value in the file is dropped.
  for (const e of lesson.exercises) delete e.affectedAt
  for (const c of corrections) {
    if (c.lesson !== lesson.id) continue
    for (const id of c.exercises) {
      const e = lesson.exercises.find((x) => x.id === id)
      if (e && (!e.affectedAt || Date.parse(c.at) < Date.parse(e.affectedAt)))
        e.affectedAt = c.at
    }
  }
}

/** Changes when a file is replaced; empty when there is none. */
function fileStamp(file: string): string {
  const st = statSync(file, { throwIfNoEntry: false })
  return st ? `${st.mtimeMs}\0${st.size}\0${st.ino}` : ""
}

function coursesDir(root: string): string {
  return join(root, "courses")
}

/** Course folders with a `course.yaml` that are not in the manifest. */
function draftIds(root: string, published: PublishedEntry[]): string[] {
  const dir = coursesDir(root)
  if (!existsSync(dir)) return []
  const listed = new Set(published.map((p) => p.id))
  return readdirSync(dir)
    .filter((name) => !name.startsWith(".") && !listed.has(name))
    .filter((name) => isDirectory(join(dir, name)))
    .filter((name) => existsSync(join(dir, name, "course.yaml")))
    .sort()
}

/** Follows symlinks; false for a dangling link or an unreadable entry. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

// Each skipped course is reported once per distinct error, not on every call.
const warned = new Set<string>()

function warnDraftOnce(root: string, id: string, error: ContentError): void {
  warnOnce(
    `${root}\0${id}\0${error.message}`,
    `Skipping draft course "${id}":\n${error.message}`
  )
}

function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return
  warned.add(key)
  console.warn(message)
}

function loadById(
  root: string,
  id: string,
  entry: PublishedEntry | null,
  origin: CatalogOrigin = "deployed"
): LoadedCourse {
  // A published course folder changes only as an in-app course gains lessons,
  // which `built.json` records, so its stamp keys the memo (v1.2 D11).
  const dir = join(coursesDir(root), id)
  return memo(
    `course\0${root}\0${id}\0${fileStamp(join(dir, "built.json"))}`,
    () => loadCourseDir(dir, entry, root, origin)
  )
}

/**
 * Published courses in manifest order, then drafts by id when drafts are on.
 * A published course whose folder fails to load throws: CI validated it, so
 * that is a bug, not a state to show. A draft that fails to load is often
 * mid-edit by the pipeline, so it is logged and left out instead of breaking
 * every page that lists courses; `getCourse` still throws for it.
 */
export function listCourses(opts: LoadOptions = {}): LoadedCourse[] {
  const roots = opts.root ? null : catalogRoots()
  const root = opts.root ?? roots!.deployed
  const includeDrafts = opts.includeDrafts ?? testHooksEnabled()
  const published = readPublished(root)
  const courses = published.map((entry) => loadById(root, entry.id, entry))
  const built = roots ? builtCatalogEntries(roots) : []
  for (const entry of built)
    courses.push(loadById(roots!.built, entry.id, entry, "built"))
  if (includeDrafts)
    // A draft never shadows a published course, deployed or built.
    for (const id of draftIds(root, [...published, ...built])) {
      try {
        courses.push(loadById(root, id, null))
      } catch (error) {
        if (!(error instanceof ContentError)) throw error
        warnDraftOnce(root, id, error)
      }
    }
  return courses
}

/**
 * One course, or null when it is unknown (or a draft with drafts off). Without
 * `opts.root`, it is found as `listCourses` lists it: a built course in the
 * catalog, else a deployed course or draft.
 */
export function getCourse(
  id: string,
  opts: LoadOptions = {}
): LoadedCourse | null {
  if (opts.root) return getRootCourse(id, opts)
  const roots = catalogRoots()
  // Checks only this id's entry, so opening a course loads no other.
  const [entry] = builtCatalogEntries(roots, id)
  if (entry) return loadById(roots.built, id, entry, "built")
  return getRootCourse(id, opts)
}

function getRootCourse(id: string, opts: LoadOptions): LoadedCourse | null {
  const root = opts.root ?? contentRoot()
  const includeDrafts = opts.includeDrafts ?? testHooksEnabled()
  const entry = readPublished(root).find((p) => p.id === id)
  if (entry) return loadById(root, id, entry)
  if (!includeDrafts || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return null
  if (!existsSync(join(coursesDir(root), id, "course.yaml"))) return null
  return loadById(root, id, null)
}
