// In-app publication (spec FR-020; plan: In-app publication). The app copies
// the exact course the Check stage passed into the built content root and
// commits its entry to the built manifest, which is the catalog's visibility
// boundary: a course is openable once, and only once, its entry commits.
//
// Every step can be interrupted and repeated. The course is copied into a
// staging folder, verified against the checked hash and renamed into place,
// so a folder under `courses/` is always complete; it stays invisible until
// the manifest names it. The manifest is replaced atomically. Recovery
// completes a committed publication and discards an uncommitted one.
//
// A commit and a cancellation are serialized by one lock, so a cancelled
// build never publishes and a published one cannot be cancelled (FR-010).

import { randomUUID } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { and, eq, inArray } from "drizzle-orm"
import { parse, stringify } from "yaml"

import { courseHash } from "@/lib/builder/evidence"
import { targetAudit, targetFiles, type Part } from "@/lib/builder/part"
import {
  applyEvent,
  BuildNotRunning,
  loadBuild,
  type DoneHook,
} from "@/lib/builder/store"
import type { Publisher } from "@/lib/builder/stages"
import { ACTIVE_BUILD_STATES, isPartKind } from "@/lib/builder/types"
import { Workspace } from "@/lib/builder/workspace"
import {
  ContentError,
  loadCourseDir,
  parseContentFile,
  readPublished,
  type CatalogRoots,
} from "@/lib/content/load"
import {
  BuiltList,
  PublishedManifest,
  type PublishedEntry,
} from "@/lib/content/schema"
import {
  byOf,
  CORRECTIONS_FILE,
  CORRECTIONS_PATH,
  Correction,
  CorrectionsFile,
} from "@/lib/content/corrections"
import { validateCourse } from "@/lib/content/validate"
import type { Db } from "@/lib/db/client"
import { copyListed, readBuiltList } from "@/lib/db/files"
import { build } from "@/lib/db/schema"

import { removeSources, saveSources } from "./sources"

/** Where unfinished copies wait; never part of the catalog. */
const STAGING = ".staging"

/** The course id is already in the catalog: publishing would shadow it. */
export class PublishConflict extends Error {
  override name = "PublishConflict"
}

/** The live course with the part added fails its checks (v1.2 D40). */
export class PartRefused extends Error {
  override name = "PartRefused"
}

// ---------------------------------------------------------------------------
// The lock

const g = globalThis as { __platoPublicationLocks?: Map<string, Promise<void>> }
const locks = (g.__platoPublicationLocks ??= new Map())

/**
 * Runs `fn` alone among publications and cancellations on `builtRoot`. The
 * app has one process, so an in-process lock serializes them.
 */
export function withPublicationLock<T>(
  builtRoot: string,
  fn: () => Promise<T> | T
): Promise<T> {
  const prev = locks.get(builtRoot) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.then(
    () => {},
    () => {}
  )
  locks.set(builtRoot, tail)
  void tail.then(() => {
    if (locks.get(builtRoot) === tail) locks.delete(builtRoot)
  })
  return run
}

// ---------------------------------------------------------------------------
// The built manifest

/**
 * The built manifest as it is on disk, without the catalog's filtering. A
 * fresh volume has none yet. Throws a `ContentError` for a manifest that does
 * not parse: publishing over it would lose its entries.
 */
export function readBuiltManifest(builtRoot: string): PublishedEntry[] {
  const file = join(builtRoot, "published.json")
  if (!existsSync(file)) return []
  return parseContentFile(PublishedManifest, builtRoot, file, "json").courses
}

/** Replaces the manifest atomically: a reader sees the old or the new one. */
export function writeBuiltManifest(
  builtRoot: string,
  entries: PublishedEntry[]
) {
  mkdirSync(builtRoot, { recursive: true })
  const file = join(builtRoot, "published.json")
  const tmp = join(builtRoot, `.published-${randomUUID()}.json`)
  const lines = entries.map((e) => `    ${JSON.stringify(e)}`).join(",\n")
  writeFileSync(
    tmp,
    entries.length
      ? `{\n  "courses": [\n${lines}\n  ]\n}\n`
      : `{ "courses": [] }\n`,
    { flag: "wx" }
  )
  try {
    renameSync(tmp, file)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

/**
 * The built course `courseId` this build planned for `requestId`, if its
 * entry committed. Matching the id as well as the request ties the entry to
 * this build: a start-over of a request whose earlier course left the
 * catalog plans a new id, so the earlier entry is not its commit. An
 * unreadable manifest counts as no commit; publishing refuses to write over
 * it.
 */
export function committedEntry(
  builtRoot: string,
  requestId: string,
  courseId: string | null
): PublishedEntry | null {
  if (!courseId) return null
  let manifest: PublishedEntry[]
  try {
    manifest = readBuiltManifest(builtRoot)
  } catch (error) {
    if (error instanceof ContentError) return null
    throw error
  }
  return (
    manifest.find((e) => e.requestId === requestId && e.id === courseId) ?? null
  )
}

/** The course id a build plans to publish, from its workspace. */
export type PlannedCourse = (buildId: string) => string | null

/**
 * Whether a build's publication committed (v1.2 D42): a course or outline
 * build's entry in the built manifest, or a lesson or checkpoint build's
 * target in its course's `built.json`. Returns the course id, or null.
 */
export function committedCourse(
  builtRoot: string,
  b: {
    id: string
    requestId: string
    targetKind: string
    targetId: string | null
    courseId: string | null
  },
  planned: PlannedCourse
): string | null {
  if (isPartKind(b.targetKind as never)) {
    if (!b.courseId || !b.targetId) return null
    try {
      const part = { kind: b.targetKind, id: b.targetId } as Part
      return isListed(liveList(builtRoot, b.courseId), part) ? b.courseId : null
    } catch {
      return null
    }
  }
  return committedEntry(builtRoot, b.requestId, planned(b.id))?.id ?? null
}

// ---------------------------------------------------------------------------
// Ids in use

function folders(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
}

/**
 * Course ids in use in either root: published entries and course folders,
 * drafts included, so a new id never shadows or reuses one (plan).
 */
export function takenCourseIds(roots: CatalogRoots): Set<string> {
  const ids = new Set<string>()
  for (const e of readPublished(roots.deployed, false)) ids.add(e.id)
  for (const id of folders(join(roots.deployed, "courses"))) ids.add(id)
  try {
    for (const e of readBuiltManifest(roots.built)) ids.add(e.id)
  } catch (error) {
    if (!(error instanceof ContentError)) throw error
  }
  for (const id of folders(join(roots.built, "courses"))) ids.add(id)
  return ids
}

// ---------------------------------------------------------------------------
// Publishing

export interface PublisherDeps {
  db: Db
  buildId: string
  roots: CatalogRoots
  /** The per-course source stores (v1.2 D20). */
  sources: string
  /** Milliseconds since the epoch. */
  now: () => number
  /**
   * Called at named points of a part's publication, for a test to fail it
   * there (v1.5 D19): `corrections-written` is after `corrections.yaml` is in
   * the live course and before `built.json` is rewritten.
   */
  fault?: (point: "corrections-written") => void
}

/**
 * The app's `Publisher`: makes the checked course openable. Idempotent: once
 * the request's entry has committed, a repeat returns it unchanged.
 */
export function appPublisher(deps: PublisherDeps): Publisher {
  return ({ courseId, requestId, root, hash, target }) =>
    withPublicationLock(deps.roots.built, () =>
      target
        ? publishPartLocked(deps, { courseId, root, part: target })
        : publishLocked(deps, { courseId, requestId, root, hash })
    )
}

async function publishLocked(
  deps: PublisherDeps,
  c: { courseId: string; requestId: string; root: string; hash: string }
): Promise<{ courseId: string }> {
  const built = deps.roots.built
  const manifest = readBuiltManifest(built)
  const done = manifest.find(
    (e) => e.requestId === c.requestId && e.id === c.courseId
  )
  if (done) return { courseId: done.id }

  // Under the lock: a build cancelled before this point never publishes.
  const { state } = loadBuild(deps.db, deps.buildId)
  if (state !== "building") throw new BuildNotRunning(state)

  const deployed = readPublished(deps.roots.deployed, false)
  if (
    deployed.some((e) => e.id === c.courseId) ||
    existsSync(join(deps.roots.deployed, "courses", c.courseId)) ||
    manifest.some((e) => e.id === c.courseId)
  )
    throw new PublishConflict(
      `The course id ${c.courseId} is already in the catalog`
    )

  const target = join(built, "courses", c.courseId)
  // A folder from an interrupted attempt: keep it only if it is the course.
  if (existsSync(target) && folderHash(built, c.courseId) !== c.hash)
    rmSync(target, { recursive: true, force: true })
  if (!existsSync(target)) {
    const stage = join(built, STAGING, randomUUID())
    try {
      cpSync(
        join(c.root, "courses", c.courseId),
        join(stage, "courses", c.courseId),
        {
          recursive: true,
          // Copies, never links: the workspace holds none, and the catalog
          // must not depend on the workspace, which is removed.
          dereference: true,
        }
      )
      if (folderHash(stage, c.courseId) !== c.hash)
        throw new Error("The copied course differs from the checked one")
      mkdirSync(join(built, "courses"), { recursive: true })
      renameSync(join(stage, "courses", c.courseId), target)
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  // The course loads from its new place before anything can open it.
  loadCourseDir(target, null, built, "built")

  // An outline's store is in place before its course can be seen (v1.2 D21,
  // D39); recovery removes it if the entry below never commits.
  if (loadBuild(deps.db, deps.buildId).targetKind === "outline")
    saveSources(deps.sources, c.courseId, new Workspace(c.root))

  writeBuiltManifest(built, [
    ...manifest,
    {
      id: c.courseId,
      requestId: c.requestId,
      publishedAt: new Date(deps.now()).toISOString(),
    },
  ])
  return { courseId: c.courseId }
}

/** The checked-course hash of `<root>/courses/<id>/`. */
function folderHash(root: string, courseId: string): string {
  return courseHash(new Workspace(root), courseId)
}

// ---------------------------------------------------------------------------
// Lessons and checkpoints (v1.2 D40–D43)

const courseDirOf = (builtRoot: string, courseId: string) =>
  join(builtRoot, "courses", courseId)

/** The live `built.json` of an in-app course, parsed. */
function liveList(builtRoot: string, courseId: string) {
  return readBuiltList(courseDirOf(builtRoot, courseId))
}

const isListed = (
  list: { built: { kind: string; id: string }[] },
  part: Part
) => list.built.some((t) => t.kind === part.kind && t.id === part.id)

/** Writes `text` to `file` through a dot-named temporary and a rename. */
function writeAtomic(file: string, text: string): void {
  mkdirSync(join(file, ".."), { recursive: true })
  const tmp = join(file, "..", `.${randomUUID()}.tmp`)
  writeFileSync(tmp, text, { flag: "wx" })
  try {
    renameSync(tmp, file)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

/** Every file of `dir`, relative, without dot names; none if it is missing. */
function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith("."))
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1))
}

/** What a part build adds to its course, read from its workspace. */
function partFiles(root: string, courseId: string, part: Part) {
  const base = `courses/${courseId}/`
  const ws = BuiltList.parse(
    JSON.parse(readFileSync(join(root, base, "built.json"), "utf8"))
  )
  const entry = ws.built.find((t) => t.kind === part.kind && t.id === part.id)
  if (!entry)
    throw new Error(`The workspace does not list ${part.kind} ${part.id}`)
  const audit = targetAudit(courseId, part)
  return {
    entry,
    content: [
      ...targetFiles(courseId, part),
      ...(entry.assets ?? []).map((a) => `${base}assets/${a}`),
    ].map((p) => p.slice(base.length)),
    audit: filesIn(join(root, audit)).map(
      (f) => `${audit.slice(base.length)}/${f}`
    ),
  }
}

/** The corrections a part build kept (v1.5 D14), as Check wrote them. */
const KeptCorrections = CorrectionsFile.extend({
  corrections: CorrectionsFile.shape.corrections.element
    .omit({ by: true, at: true })
    .array(),
})

function keptCorrections(root: string) {
  const path = join(root, CORRECTIONS_PATH)
  return existsSync(path)
    ? KeptCorrections.parse(JSON.parse(readFileSync(path, "utf8"))).corrections
    : []
}

/**
 * Appends a build's corrections to a course folder's `corrections.yaml`,
 * each with its target and the publish time, skipping one already there for
 * that target, so a retry leaves one entry (v1.5 D19).
 */
export function appendCorrections(
  dir: string,
  kept: ReturnType<typeof keptCorrections>,
  by: string,
  at: string
): void {
  const path = join(dir, CORRECTIONS_FILE)
  const existing: Correction[] = existsSync(path)
    ? CorrectionsFile.parse(
        parse(readFileSync(path, "utf8"), { schema: "failsafe" })
      ).corrections
    : []
  const added = kept
    .filter(
      (k) =>
        !existing.some(
          (e) => e.lesson === k.lesson && e.passage === k.passage && e.by === by
        )
    )
    .map((k) => ({ ...k, by, at }))
  if (added.length)
    writeAtomic(path, stringify({ corrections: [...existing, ...added] }))
}

async function publishPartLocked(
  deps: PublisherDeps,
  c: { courseId: string; root: string; part: Part }
): Promise<{ courseId: string }> {
  const live = courseDirOf(deps.roots.built, c.courseId)
  const list = liveList(deps.roots.built, c.courseId)
  // (1) One active build per target: listed means this build committed.
  if (isListed(list, c.part)) return { courseId: c.courseId }
  // (2) Under the lock: a build cancelled before this point never publishes.
  const { state } = loadBuild(deps.db, deps.buildId)
  if (state !== "building") throw new BuildNotRunning(state)

  const from = join(c.root, "courses", c.courseId)
  const { entry, content, audit } = partFiles(c.root, c.courseId, c.part)
  const listed = {
    ...entry,
    publishedAt: new Date(deps.now()).toISOString(),
  }
  const next = { built: [...list.built, listed] }
  const kept = keptCorrections(c.root)

  // (3) The live course's listed content with the part added, checked.
  const stage = join(deps.roots.built, STAGING, randomUUID())
  try {
    const staged = join(stage, "courses", c.courseId)
    copyListed(live, staged, list)
    for (const f of [...content, ...audit]) {
      mkdirSync(join(staged, f, ".."), { recursive: true })
      cpSync(join(from, f), join(staged, f))
    }
    writeFileSync(join(staged, "built.json"), JSON.stringify(next, null, 1))
    // The corrections are checked with the course they join (D19).
    appendCorrections(staged, kept, byOf(c.part), listed.publishedAt)
    const errors = validateCourse(c.courseId, {
      root: stage,
      publish: true,
    }).findings.filter((f) => f.level === "error")
    if (errors.length)
      throw new PartRefused(
        `The course with this ${c.part.kind} fails its checks: ${errors[0].message}`
      )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }

  // (4) Into the live course, where nothing shows them until (6). Audit files
  // join the folder one by one, keeping an earlier build's reports (D43).
  for (const f of [...content, ...audit]) {
    mkdirSync(join(live, f, ".."), { recursive: true })
    cpSync(join(from, f), join(live, f))
  }
  // (4b) The corrections, before the listing: the loader shows only those
  // whose target the listing names, and a retry adds none twice (D19).
  appendCorrections(live, kept, byOf(c.part), listed.publishedAt)
  deps.fault?.("corrections-written")
  // (5) The lesson's passages, before the listing (D21).
  if (c.part.kind === "lesson") {
    const passages = join("passages", `${c.part.id}.json`)
    writeAtomic(
      join(deps.sources, c.courseId, passages),
      readFileSync(join(c.root, passages), "utf8")
    )
  }
  // (6) The commit.
  writeAtomic(join(live, "built.json"), `${JSON.stringify(next, null, 1)}\n`)
  // (7) A complete course needs its store no more.
  if (isComplete(deps.roots.built, c.courseId))
    removeSources(deps.sources, c.courseId)
  return { courseId: c.courseId }
}

/** Whether `built.json` lists every lesson and checkpoint of the outline. */
export function isComplete(builtRoot: string, courseId: string): boolean {
  const course = loadCourseDir(
    courseDirOf(builtRoot, courseId),
    null,
    builtRoot,
    "built"
  )
  return (
    course.outline.every((l) => course.lessonsById.has(l.id)) &&
    course.course.modules.every((m) => course.checkpoints.has(m.id))
  )
}

/**
 * A part build that ended without publishing (v1.2 D43): its reports on other
 * lessons join the live audit folder, and what a stopped publication of it
 * left unlisted goes. Run under the lock, before its workspace is removed.
 */
export function finishUnpublishedPart(
  builtRoot: string,
  workspaceRoot: string,
  courseId: string,
  part: Part
): Promise<void> {
  return withPublicationLock(builtRoot, () =>
    finishUnpublishedPartNow(builtRoot, workspaceRoot, courseId, part)
  )
}

/** `finishUnpublishedPart` for recovery, when nothing else can hold the lock. */
export function finishUnpublishedPartNow(
  builtRoot: string,
  workspaceRoot: string,
  courseId: string,
  part: Part
): void {
  {
    const live = courseDirOf(builtRoot, courseId)
    if (!existsSync(live)) return
    const audit = targetAudit(courseId, part).slice(
      `courses/${courseId}/`.length
    )
    const kept = join(workspaceRoot, "courses", courseId, audit)
    for (const f of filesIn(kept))
      if (/^errors-.+\.yaml$/.test(f)) {
        mkdirSync(join(live, audit), { recursive: true })
        cpSync(join(kept, f), join(live, audit, f))
      }
    if (!isListed(liveList(builtRoot, courseId), part))
      removeUnlisted(live, courseId, [part])
  }
}

/**
 * Removes the files of `parts` from a live course that does not list them:
 * their content and their audit files, except reports on other lessons.
 */
function removeUnlisted(live: string, courseId: string, parts: Part[]) {
  const base = `courses/${courseId}/`
  for (const part of parts) {
    for (const f of targetFiles(courseId, part))
      rmSync(join(live, f.slice(base.length)), { force: true })
    const audit = join(live, targetAudit(courseId, part).slice(base.length))
    for (const f of filesIn(audit))
      if (!/^errors-.+\.yaml$/.test(f)) rmSync(join(audit, f), { force: true })
  }
}

/**
 * Recovery of part publications (v1.2 D41): in each in-app course, files of
 * lessons and checkpoints `built.json` does not list are removed, as are
 * figures no entry names and the store's passages of unlisted lessons,
 * except for the parts in `keep` (`<course>/<kind>-<id>`), whose builds at
 * Publish may still commit. A complete course's store goes (D21).
 */
export function discardUnlistedParts(
  builtRoot: string,
  sourcesRoot: string,
  keep: ReadonlySet<string> = new Set()
): string[] {
  const removed: string[] = []
  for (const courseId of folders(join(builtRoot, "courses"))) {
    const live = courseDirOf(builtRoot, courseId)
    if (!existsSync(join(live, "built.json"))) continue
    let list: ReturnType<typeof liveList>
    try {
      list = liveList(builtRoot, courseId)
    } catch {
      continue // Unreadable: removing what it may name would lose it.
    }
    const kept = (part: Part) => keep.has(`${courseId}/${part.kind}-${part.id}`)
    const unlisted: Part[] = []
    const lessonIds = new Set(
      filesIn(join(live, "lessons")).map((f) => f.replace(/\.(yaml|md)$/, ""))
    )
    for (const id of lessonIds) unlisted.push({ kind: "lesson", id })
    for (const f of filesIn(join(live, "checkpoints")))
      unlisted.push({ kind: "checkpoint", id: f.replace(/\.yaml$/, "") })
    for (const f of filesIn(join(live, "_audit"))) {
      const m = /^(lesson|checkpoint)-([^/]+)\//.exec(f)
      if (m) unlisted.push({ kind: m[1] as Part["kind"], id: m[2] })
    }
    const gone = unlisted.filter((p) => !isListed(list, p) && !kept(p))
    removeUnlisted(live, courseId, gone)
    removed.push(...new Set(gone.map((p) => `${courseId}/${p.kind}-${p.id}`)))
    if (![...keep].some((k) => k.startsWith(`${courseId}/`))) {
      const named = new Set(list.built.flatMap((t) => t.assets ?? []))
      for (const f of filesIn(join(live, "assets")))
        if (!named.has(f)) rmSync(join(live, "assets", f), { force: true })
    }
    const passages = join(sourcesRoot, courseId, "passages")
    for (const f of filesIn(passages)) {
      const part: Part = { kind: "lesson", id: f.replace(/\.json$/, "") }
      if (!isListed(list, part) && !kept(part))
        rmSync(join(passages, f), { force: true })
    }
    try {
      if (isComplete(builtRoot, courseId)) removeSources(sourcesRoot, courseId)
    } catch {
      // A course that does not load is left as it is.
    }
  }
  return removed
}

/**
 * Removes stores no course needs (v1.2 D21): dot-named leftovers, and stores
 * whose course is not in the built manifest, unless an active build at
 * Publish (`keep`) may still commit it.
 */
export function discardOrphanStores(
  builtRoot: string,
  sourcesRoot: string,
  keep: ReadonlySet<string> = new Set()
): void {
  if (!existsSync(sourcesRoot)) return
  let listed: Set<string>
  try {
    listed = new Set(readBuiltManifest(builtRoot).map((e) => e.id))
  } catch (error) {
    if (error instanceof ContentError) return
    throw error
  }
  for (const e of readdirSync(sourcesRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith(".") || (!listed.has(e.name) && !keep.has(e.name)))
      rmSync(join(sourcesRoot, e.name), { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// Cancellation

export type CancelResult =
  | { cancelled: true }
  /** Publication already committed: the build finishes as *Done*. */
  | { cancelled: false; reason: "published" }
  /** The build had already ended. */
  | { cancelled: false; reason: "ended" }

/**
 * Cancels an active build unless its publication has committed (FR-010).
 * Serialized with publication, so exactly one of the two wins.
 */
export function cancelBuild(
  db: Db,
  buildId: string,
  roots: CatalogRoots,
  at: number,
  planned: PlannedCourse
): Promise<CancelResult> {
  return withPublicationLock(roots.built, (): CancelResult => {
    const row = db
      .select({
        id: build.id,
        requestId: build.requestId,
        origin: build.origin,
        stage: build.stage,
        targetKind: build.targetKind,
        targetId: build.targetId,
        courseId: build.courseId,
      })
      .from(build)
      .where(
        and(
          eq(build.id, buildId),
          inArray(build.state, [...ACTIVE_BUILD_STATES])
        )
      )
      .get()
    if (!row) return { cancelled: false, reason: "ended" }
    if (
      row.origin === "app" &&
      row.stage === "publish" &&
      committedCourse(roots.built, row, planned)
    )
      return { cancelled: false, reason: "published" }
    applyEvent(db, buildId, { type: "cancel" }, at)
    return { cancelled: true }
  })
}

/**
 * Ends a paused build as cancelled and runs `create` in the same transaction,
 * for a rebuild from a step (v1.4 FR-006): the request holds one active
 * outline build, so the new one cannot exist beside it. Serialized with
 * publication as `cancelBuild` is. Nothing is written if `create` throws.
 */
export function replaceBuild(
  db: Db,
  buildId: string,
  roots: CatalogRoots,
  at: number,
  planned: PlannedCourse,
  create: () => void
): Promise<CancelResult> {
  return withPublicationLock(roots.built, (): CancelResult => {
    const row = db
      .select({
        id: build.id,
        requestId: build.requestId,
        origin: build.origin,
        state: build.state,
        stage: build.stage,
        targetKind: build.targetKind,
        targetId: build.targetId,
        courseId: build.courseId,
      })
      .from(build)
      .where(eq(build.id, buildId))
      .get()
    if (!row || row.state !== "paused")
      return { cancelled: false, reason: "ended" }
    if (
      row.origin === "app" &&
      row.stage === "publish" &&
      committedCourse(roots.built, row, planned)
    )
      return { cancelled: false, reason: "published" }
    db.transaction(() => {
      applyEvent(db, buildId, { type: "cancel" }, at)
      create()
    })
    return { cancelled: true }
  })
}

// ---------------------------------------------------------------------------
// Recovery

/**
 * Completes publications that committed without the build recording it:
 * each active app build at Publish whose planned course is in the built
 * manifest ends *Done*. Returns the builds it completed.
 */
export function completeCommittedPublications(
  db: Db,
  roots: CatalogRoots,
  at: number,
  planned: PlannedCourse,
  onDone?: DoneHook
): string[] {
  const done: string[] = []
  for (const b of db
    .select({
      id: build.id,
      requestId: build.requestId,
      targetKind: build.targetKind,
      targetId: build.targetId,
      courseId: build.courseId,
    })
    .from(build)
    .where(
      and(
        eq(build.origin, "app"),
        // Only a build at Publish can have committed; `published` is refused
        // at any other stage, say a start-over of an earlier published request.
        eq(build.stage, "publish"),
        inArray(build.state, [...ACTIVE_BUILD_STATES])
      )
    )
    .all()) {
    const courseId = committedCourse(roots.built, b, planned)
    if (!courseId) continue
    applyEvent(db, b.id, { type: "published", courseId }, at, onDone)
    done.push(b.id)
  }
  return done
}

/**
 * Discards what uncommitted publications left behind: staging copies, and
 * course folders the manifest does not name, except the one an active
 * build in `keep` may still commit. Nothing removed was ever visible.
 */
export function discardUncommitted(
  builtRoot: string,
  keep: ReadonlySet<string> = new Set()
): string[] {
  rmSync(join(builtRoot, STAGING), { recursive: true, force: true })
  let listed: Set<string>
  try {
    listed = new Set(readBuiltManifest(builtRoot).map((e) => e.id))
  } catch (error) {
    // An unreadable manifest: removing folders it may name would lose them.
    if (error instanceof ContentError) return []
    throw error
  }
  const removed: string[] = []
  for (const id of folders(join(builtRoot, "courses"))) {
    if (listed.has(id) || keep.has(id)) continue
    rmSync(join(builtRoot, "courses", id), { recursive: true, force: true })
    removed.push(id)
  }
  return removed
}

/** The course id a build's workspace plans to publish, once Write chose it. */
export function plannedCourseId(workspaceRoot: string): string | null {
  try {
    const raw = readFileSync(
      join(workspaceRoot, "stages", "course.json"),
      "utf8"
    )
    const id = (JSON.parse(raw) as { courseId?: unknown }).courseId
    return typeof id === "string" ? id : null
  } catch {
    return null
  }
}
