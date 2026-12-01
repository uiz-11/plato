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

import { courseHash } from "@/lib/builder/evidence"
import { applyEvent, BuildNotRunning, loadBuild } from "@/lib/builder/store"
import type { Publisher } from "@/lib/builder/stages"
import { ACTIVE_BUILD_STATES } from "@/lib/builder/types"
import { Workspace } from "@/lib/builder/workspace"
import {
  ContentError,
  loadCourseDir,
  parseContentFile,
  readPublished,
  type CatalogRoots,
} from "@/lib/content/load"
import { PublishedManifest, type PublishedEntry } from "@/lib/content/schema"
import type { Db } from "@/lib/db/client"
import { build } from "@/lib/db/schema"

/** Where unfinished copies wait; never part of the catalog. */
const STAGING = ".staging"

/** The course id is already in the catalog: publishing would shadow it. */
export class PublishConflict extends Error {
  override name = "PublishConflict"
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
function writeBuiltManifest(builtRoot: string, entries: PublishedEntry[]) {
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
  /** Milliseconds since the epoch. */
  now: () => number
}

/**
 * The app's `Publisher`: makes the checked course openable. Idempotent: once
 * the request's entry has committed, a repeat returns it unchanged.
 */
export function appPublisher(deps: PublisherDeps): Publisher {
  return ({ courseId, requestId, root, hash }) =>
    withPublicationLock(deps.roots.built, () =>
      publishLocked(deps, { courseId, requestId, root, hash })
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
        requestId: build.requestId,
        origin: build.origin,
        stage: build.stage,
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
      committedEntry(roots.built, row.requestId, planned(buildId))
    )
      return { cancelled: false, reason: "published" }
    applyEvent(db, buildId, { type: "cancel" }, at)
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
  planned: PlannedCourse
): string[] {
  const done: string[] = []
  for (const b of db
    .select({ id: build.id, requestId: build.requestId })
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
    const entry = committedEntry(roots.built, b.requestId, planned(b.id))
    if (!entry) continue
    applyEvent(db, b.id, { type: "published", courseId: entry.id }, at)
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
