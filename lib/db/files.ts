// Backup and restore of the SQLite file, the built catalog (§12.2; v1.1 plan:
// Deployment and restore) and the course source stores (v1.2 D22–D24).
//
// Used by the server at start-up (a staged restore) and by `db:backup` and
// `db:restore`, which also run inside the image with plain `node` (type
// stripping). So this file imports only Node built-ins and better-sqlite3,
// and uses no TypeScript-only runtime syntax.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"

import Database from "better-sqlite3"

/**
 * Tables a Plato database must have to be restored (§6). One of the two
 * courses-or-subjects tables is enough: v1.6's file has `course_request`, and
 * v2's, which dropped it, has `subject` (v2 D48).
 */
const REQUIRED_TABLES = ["__drizzle_migrations", "settings"]
const EITHER_TABLE = ["course_request", "subject"]

/** How long a staged restore stays valid before the server ignores it. */
export const RESTORE_MAX_AGE_MS = 60 * 60 * 1000

export interface DbFileInfo {
  /** Migrations applied to the file. */
  migrations: number
  /** Rows in `course_request` and `attempt`, as a quick sanity read-out. */
  requests: number
  attempts: number
}

/**
 * Opens `path` read-only and checks it is an intact Plato database. A
 * read-only connection to a WAL database creates -wal and -shm files it cannot
 * remove, so empty ones it created are removed afterwards. With
 * `migrationsFolder`, also refuses a file migrated by a newer build than the
 * one whose migrations are in that folder: this build could not read it.
 * Throws with a message naming what is wrong.
 */
export function checkDbFile(
  path: string,
  migrationsFolder?: string
): DbFileInfo {
  if (!existsSync(path)) throw new Error(`${path} does not exist`)
  const hadSideFiles = existsSync(`${path}-wal`) || existsSync(`${path}-shm`)
  let db: Database.Database
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
  } catch (error) {
    throw new Error(unreadable(path, error))
  }
  try {
    let integrity: unknown
    try {
      integrity = db.pragma("integrity_check", { simple: true })
    } catch (error) {
      throw new Error(unreadable(path, error))
    }
    if (integrity !== "ok")
      throw new Error(`${path} failed its integrity check: ${integrity}`)
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .pluck()
        .all() as string[]
    )
    const missing = REQUIRED_TABLES.filter((t) => !tables.has(t))
    if (!EITHER_TABLE.some((t) => tables.has(t)))
      missing.push(EITHER_TABLE.join(" or "))
    if (missing.length)
      throw new Error(
        `${path} is not a Plato database: no ${missing.join(", ")} table`
      )
    if (migrationsFolder) {
      // Drizzle records each migration's journal `when` as `created_at`.
      const applied = Number(
        db
          .prepare("SELECT max(created_at) FROM __drizzle_migrations")
          .pluck()
          .get() ?? 0
      )
      const known = latestMigration(migrationsFolder)
      if (applied > known)
        throw new Error(
          `${path} was migrated by a newer version of Plato than this one; deploy that version before restoring it`
        )
    }
    const count = (table: string) =>
      tables.has(table)
        ? (db.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number)
        : 0
    return {
      migrations: count("__drizzle_migrations"),
      requests: count("course_request"),
      attempts: count("attempt"),
    }
  } finally {
    db.close()
    if (!hadSideFiles) removeEmptySideFiles(path)
  }
}

/** Removes `<path>-wal` (if empty) and `<path>-shm`. */
function removeEmptySideFiles(path: string): void {
  const wal = `${path}-wal`
  if (existsSync(wal) && statSync(wal).size > 0) return
  rmSync(wal, { force: true })
  rmSync(`${path}-shm`, { force: true })
}

/** The newest migration's timestamp in drizzle's journal. */
function latestMigration(migrationsFolder: string): number {
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8")
  ) as { entries: { when: number }[] }
  return Math.max(0, ...journal.entries.map((e) => e.when))
}

/**
 * Writes a consistent copy of the database at `src` to `dest` with
 * `VACUUM INTO`, which is safe while the server is running, then checks the
 * copy. Refuses to overwrite `dest`, and removes the copy if it fails its
 * check.
 */
export function backupDb(src: string, dest: string): DbFileInfo {
  if (!existsSync(src)) throw new Error(`No database at ${src}`)
  if (existsSync(dest)) throw new Error(`${dest} already exists`)
  mkdirSync(dirname(resolve(dest)), { recursive: true })
  // Not read-only: a read-only connection cannot read a WAL database whose
  // -shm file it may not create, and VACUUM INTO never writes to `src`.
  try {
    const db = new Database(src, { fileMustExist: true })
    try {
      db.pragma("busy_timeout = 5000")
      db.prepare("VACUUM INTO ?").run(resolve(dest))
    } finally {
      db.close()
    }
    return checkDbFile(dest)
  } catch (error) {
    // `dest` did not exist before, so anything there is this failed copy.
    rmSync(dest, { force: true })
    throw error
  }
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

/**
 * `PLATO_BUILT_DIR`, or `built/` beside the database: `builtContentRoot` in
 * `lib/content/load.ts`, repeated here for the plain-`node` scripts.
 */
export function builtDirOf(
  env: Record<string, string | undefined> = process.env
): string {
  if (env.PLATO_BUILT_DIR) return resolve(env.PLATO_BUILT_DIR)
  return join(dirname(resolve(env.PLATO_DB_PATH || "plato.db")), "built")
}

/** Builds that are still unfinished work (`ACTIVE_BUILD_STATES`). */
const ACTIVE_BUILDS = "('queued', 'building', 'paused')"

/**
 * Where the kept Research sources of unfinished courses are, one folder per
 * course: `course-sources/` beside the database (v1.2 D20).
 */
export function sourcesDirOf(dbPath: string): string {
  return join(dirname(resolve(dbPath)), "course-sources")
}

/** Where a backup folder keeps the database, catalog and source stores. */
export const BACKUP_DB = "plato.db"
export const BACKUP_BUILT = "built"
export const BACKUP_SOURCES = "course-sources"

export interface BackupInfo extends DbFileInfo {
  /** Published built courses in the backup. */
  courses: number
  /** Those that are unfinished and carry their source store. */
  stores: number
}

/** The points of a course's copy where publication may overtake it. */
export type CopyStep = "store found" | "store copied" | "list read"

/**
 * Writes a backup folder (plan: Deployment and restore): a consistent copy
 * of the database without unfinished builds, the built catalog
 * (`PLATO_BUILT_DIR`) limited to the courses of its *Done* builds, which
 * learner progress refers to, and those courses' source stores. Credentials
 * live outside all three, so none are copied. Safe while the server runs: the database is copied first, and a
 * course is in the manifest before its build is *Done*, so every *Done*
 * build's course is there when the manifest is read. Refuses to overwrite
 * `dest`, and removes it if anything fails.
 */
export function backup(
  src: string,
  builtDir: string,
  dest: string,
  /** For tests, to publish between the steps of a copy. */
  onStep?: (step: CopyStep, courseId: string) => void,
  /** After `plato.db` is written and checked, before `built/` is copied. */
  onDb?: () => void
): BackupInfo {
  if (existsSync(dest)) throw new Error(`${dest} already exists`)
  mkdirSync(dest, { recursive: true })
  try {
    const db = join(dest, BACKUP_DB)
    backupDb(src, db)
    const done = withoutUnfinishedWork(db)
    onDb?.()
    const stores = join(dest, BACKUP_SOURCES)
    mkdirSync(stores)
    const courses = copyBuilt(
      { built: builtDir, stores: sourcesDirOf(src) },
      { built: join(dest, BACKUP_BUILT), stores },
      done,
      onStep
    )
    return { ...checkDbFile(db), courses, stores: readdirSync(stores).length }
  } catch (error) {
    rmSync(dest, { recursive: true, force: true })
    throw error
  }
}

/**
 * Deletes unfinished builds from a copy, with their steps, activity and
 * notices, then vacuums so no deleted page keeps them. Returns the course
 * ids of *Done* builds. A database from before v1.1 has no builds.
 */
function withoutUnfinishedWork(path: string): Set<string> {
  const db = new Database(path, { fileMustExist: true })
  try {
    db.pragma("foreign_keys = ON")
    const hasBuilds = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'build'"
      )
      .get()
    if (!hasBuilds) return new Set()
    db.prepare(`DELETE FROM build WHERE state IN ${ACTIVE_BUILDS}`).run()
    db.exec("VACUUM")
    return new Set(
      db
        .prepare("SELECT course_id FROM build WHERE state = 'done'")
        .pluck()
        .all() as string[]
    )
  } finally {
    db.close()
  }
}

interface ManifestEntry {
  id: string
}

/** The entries of `<root>/published.json`; none when it is missing. */
function readManifest(root: string): ManifestEntry[] {
  const file = join(root, "published.json")
  if (!existsSync(file)) return []
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${message(error)}`)
  }
  const courses = (value as { courses?: unknown } | null)?.courses
  if (
    !Array.isArray(courses) ||
    !courses.every(
      (c) =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as ManifestEntry).id === "string" &&
        /^[a-z0-9][a-z0-9-]*$/.test((c as ManifestEntry).id)
    )
  )
    throw new Error(`${file} is not a course manifest`)
  return courses as ManifestEntry[]
}

function writeManifest(root: string, entries: ManifestEntry[]): void {
  mkdirSync(root, { recursive: true })
  writeFileSync(
    join(root, "published.json"),
    JSON.stringify({ courses: entries }, null, 2) + "\n"
  )
}

interface CourseRoots {
  built: string
  stores: string
}

/**
 * Copies the manifest's courses in `keep`, their folders and the source
 * stores of the unfinished ones; returns how many courses.
 */
function copyBuilt(
  from: CourseRoots,
  to: CourseRoots,
  keep: Set<string>,
  onStep?: (step: CopyStep, courseId: string) => void
): number {
  const entries = readManifest(from.built).filter(
    (e) => keep.has(e.id) && existsSync(join(from.built, "courses", e.id))
  )
  for (const e of entries) {
    const course = join(from.built, "courses", e.id)
    const dest = join(to.built, "courses", e.id)
    // Only an in-app course has `built.json` (v1.2 D1); it may still grow.
    if (existsSync(join(course, "built.json")))
      copyInApp(
        course,
        dest,
        join(from.stores, e.id),
        join(to.stores, e.id),
        (step) => onStep?.(step, e.id)
      )
    else cpSync(course, dest, { recursive: true })
  }
  writeManifest(to.built, entries)
  return entries.length
}

/**
 * Whether `path` is there. Unlike `existsSync`, only a missing file is "no":
 * a store that cannot be reached must fail the backup, not be left out.
 */
function present(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false }) !== undefined
}

/**
 * Copies an in-app course while lessons may publish into it (v1.2 D22): the
 * store, then `built.json`, then what that list names. A store is removed
 * only once the list is complete, so if it goes before its copy is done, the
 * partial copy is dropped and the list is read again.
 */
function copyInApp(
  course: string,
  dest: string,
  store: string,
  storeDest: string,
  onStep: (step: CopyStep) => void
): void {
  // An error after the store has gone is the removal's doing.
  const fromStore = (copy: () => void) => {
    try {
      copy()
    } catch (error) {
      if (present(store)) throw error
    }
  }
  const passages = join(store, "passages")
  if (present(store)) {
    onStep("store found")
    fromStore(() => copyVisible(store, storeDest, (path) => path !== passages))
  }
  onStep("store copied")
  let list = readBuiltList(course)
  onStep("list read")
  fromStore(() => {
    for (const t of list.built) {
      const file = join("passages", `${t.id}.json`)
      if (t.kind === "lesson" && present(join(store, file)))
        cpSync(join(store, file), join(storeDest, file))
    }
  })
  if (!present(store)) {
    rmSync(storeDest, { recursive: true, force: true })
    list = readBuiltList(course)
  }
  copyListed(course, dest, list)
}

/** `cpSync` of a folder without dot names, which are writes in progress. */
function copyVisible(
  from: string,
  to: string,
  keep: (path: string) => boolean = () => true
): void {
  cpSync(from, to, {
    recursive: true,
    filter: (path) =>
      path === from || (!basename(path).startsWith(".") && keep(path)),
  })
}

export interface ListedCourse {
  /** `built.json` as it was read. */
  text: string
  built: { kind: "lesson" | "checkpoint"; id: string; assets?: string[] }[]
}

/** An in-app course's `built.json`, with names that are safe to copy. */
export function readBuiltList(course: string): ListedCourse {
  const file = join(course, "built.json")
  const text = readFileSync(file, "utf8")
  let built: unknown
  try {
    built = (JSON.parse(text) as { built?: unknown } | null)?.built
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${message(error)}`)
  }
  const named = (v: unknown, pattern: RegExp) =>
    typeof v === "string" && pattern.test(v)
  if (
    !Array.isArray(built) ||
    !built.every(
      (t: ListedCourse["built"][number] | null) =>
        (t?.kind === "lesson" || t?.kind === "checkpoint") &&
        named(t.id, /^[a-z0-9][a-z0-9-]*$/) &&
        (t.assets === undefined ||
          (Array.isArray(t.assets) &&
            t.assets.every((a) => named(a, /^[A-Za-z0-9][A-Za-z0-9._-]*$/))))
    )
  )
    throw new Error(`${file} is not a built list`)
  return { text, built: built as ListedCourse["built"] }
}

/** Copies what `built.json` lists, and nothing a publication left (D23). */
export function copyListed(from: string, to: string, list: ListedCourse): void {
  const copy = (...path: string[]) => {
    const dest = join(to, ...path)
    mkdirSync(dirname(dest), { recursive: true })
    cpSync(join(from, ...path), dest)
  }
  copy("course.yaml")
  // The corrections of a lesson stay with the course (v1.5 D19); the loader
  // shows only those whose target is listed.
  if (existsSync(join(from, "corrections.yaml"))) copy("corrections.yaml")
  writeFileSync(join(to, "built.json"), list.text)
  for (const t of list.built) {
    if (t.kind === "lesson") {
      copy("lessons", `${t.id}.yaml`)
      copy("lessons", `${t.id}.md`)
    } else copy("checkpoints", `${t.id}.yaml`)
    for (const name of t.assets ?? []) copy("assets", name)
  }
  const audit = join(from, "_audit")
  if (!existsSync(audit)) return
  const listed = new Set(list.built.map((t) => `${t.kind}-${t.id}`))
  for (const folder of readdirSync(audit)) {
    if (!/^(lesson|checkpoint)-/.test(folder)) continue
    if (listed.has(folder))
      copyVisible(join(audit, folder), join(to, "_audit", folder))
    // An unpublished target keeps only its reports on other lessons (D10).
    else
      for (const name of readdirSync(join(audit, folder)))
        if (/^errors-.+\.yaml$/.test(name)) copy("_audit", folder, name)
  }
}

/** Throws unless `root` holds a manifest whose every course folder is there. */
function checkBuilt(root: string): number {
  if (!existsSync(join(root, "published.json")))
    throw new Error(`${root} has no published.json`)
  const entries = readManifest(root)
  for (const e of entries)
    if (!existsSync(join(root, "courses", e.id)))
      throw new Error(`${root} is missing the course folder of ${e.id}`)
  return entries.length
}

/** Where a restore waits for the next start (`<db>.restore`). */
export function pendingRestorePath(dbPath: string): string {
  return `${dbPath}.restore`
}

/** Where a restore's built catalog waits beside the live one. */
export function pendingBuiltPath(builtDir: string): string {
  return `${resolve(builtDir)}.restore`
}

/** Where a restore's source stores wait beside the live ones. */
export function pendingSourcesPath(dbPath: string): string {
  return `${sourcesDirOf(dbPath)}.restore`
}

/**
 * Checks a backup and writes a copy of it beside the live database as
 * `<db>.restore`, with `VACUUM INTO`. So the staged file is one rollback-mode
 * file even when the backup is a WAL database (such as a `pre-restore` file),
 * with its WAL folded in. The server swaps it in at its next start, if that is within
 * `RESTORE_MAX_AGE_MS` (`applyPendingRestore`), so the live file is never
 * replaced under a running connection.
 *
 * A backup folder (`backup`) also stages its built catalog as
 * `<builtDir>.restore` and its source stores as `course-sources.restore`, an
 * empty folder when it has none, both swapped in with the database. A lone
 * database file, as v1 wrote, leaves both as they are.
 */
export function stageRestore(
  backup: string,
  dbPath: string,
  migrationsFolder?: string,
  now: Date = new Date(),
  builtDir?: string
): { staged: string; info: DbFileInfo; courses: number | null } {
  const folder = existsSync(backup) && statSync(backup).isDirectory()
  const dbFile = folder ? join(backup, BACKUP_DB) : backup
  if (resolve(dbFile) === resolve(dbPath))
    throw new Error("The backup is the live database itself")
  const staged = pendingRestorePath(dbPath)
  if (resolve(dbFile) === resolve(staged))
    throw new Error(
      `The backup is the staged file itself; it is already staged, so restart within the hour, or copy it elsewhere and stage that`
    )
  if (folder && !builtDir)
    throw new Error("Restoring a backup folder needs the built catalog's path")
  checkDbFile(dbFile, migrationsFolder)
  const builtFrom = join(backup, BACKUP_BUILT)
  const courses = folder ? checkBuilt(builtFrom) : null
  // Replace an earlier staged restore, and any side files it left.
  for (const suffix of ["", "-wal", "-shm"])
    rmSync(staged + suffix, { force: true })
  const stagedStores = pendingSourcesPath(dbPath)
  const clearFolders = () => {
    if (builtDir)
      rmSync(pendingBuiltPath(builtDir), { recursive: true, force: true })
    rmSync(stagedStores, { recursive: true, force: true })
  }
  clearFolders()
  let info: DbFileInfo
  try {
    if (folder) {
      cpSync(builtFrom, pendingBuiltPath(builtDir!), { recursive: true })
      const stores = join(backup, BACKUP_SOURCES)
      if (existsSync(stores)) cpSync(stores, stagedStores, { recursive: true })
      else mkdirSync(stagedStores, { recursive: true })
    }
    info = backupDb(dbFile, staged)
  } catch (error) {
    clearFolders()
    throw error
  }
  // Its age counts from staging (`now` is for tests).
  utimesSync(staged, now, now)
  return { staged, info, courses }
}

export type RestoreResult =
  | {
      status: "restored"
      info: DbFileInfo
      previous: string | null
      /** Why the previous database could not be checkpointed, if it could not. */
      previousError?: string | null
      /** Courses in the restored built catalog; null when none was staged. */
      courses?: number | null
      /** Where the previous built catalog went, if it was replaced. */
      builtPrevious?: string | null
      /** Where the previous source stores went, if they were replaced. */
      sourcesPrevious?: string | null
    }
  | { status: "expired"; movedTo: string }
  | { status: "rejected"; movedTo: string; reason: string }

/**
 * At start-up, before the database is opened: if a restore is staged, move
 * the current database aside as `<db>.pre-restore-<stamp>` and put the staged
 * file in its place.
 *
 * - A staged file older than `maxAgeMs` is not applied: it is renamed to
 *   `<db>.restore-expired-<stamp>`, so a forgotten restore never rolls the
 *   data back at some later restart.
 * - The current database is checkpointed first, so it is normally one file
 *   with no WAL. If that fails (a corrupt file), it is moved aside as it is,
 *   with its -wal and -shm, and the restore goes ahead.
 * - With no live database, the staged file is applied whatever its age.
 * - A staged file that is not a Plato database this build can read is
 *   renamed to `<db>.restore-rejected-<stamp>` and the live file is kept, so
 *   the server still starts and whoever runs it can read the logs. With no
 *   live database it is kept and this throws instead.
 * - Throws if renaming fails.
 * - With `builtDir`, a built catalog staged beside it (`<builtDir>.restore`)
 *   is checked with the database, set aside with it, and swapped in just
 *   before it, the live one moving to `<builtDir>.pre-restore-<stamp>`. A
 *   swap cut off between the two leaves the database staged, so the next
 *   start finishes it. A staged catalog without a staged database is ignored.
 * - Staged source stores (`course-sources.restore`) are swapped or set aside
 *   in the same way as the catalog.
 *
 * Returns null when nothing is staged.
 */
export function applyPendingRestore(
  dbPath: string,
  options: {
    migrationsFolder?: string
    now?: Date
    maxAgeMs?: number
    /** How long to wait for another connection's lock (tests shorten it). */
    busyTimeoutMs?: number
    /** `PLATO_BUILT_DIR`, whose staged catalog is restored with the database. */
    builtDir?: string
  } = {}
): RestoreResult | null {
  const now = options.now ?? new Date()
  const maxAgeMs = options.maxAgeMs ?? RESTORE_MAX_AGE_MS
  const staged = pendingRestorePath(dbPath)
  if (!existsSync(staged)) return null
  const stamp = now.toISOString().replace(/[:.]/g, "-")
  // With no live database (a swap cut off after the live file moved), the
  // staged file is the only data there is: apply it whatever its age, and
  // never set it aside, or the server would start on a new, empty database.
  const live = existsSync(dbPath)
  const builtDir = options.builtDir ? resolve(options.builtDir) : null
  const builtStaged =
    builtDir && existsSync(pendingBuiltPath(builtDir))
      ? pendingBuiltPath(builtDir)
      : null
  const sourcesDir = sourcesDirOf(dbPath)
  const sourcesStaged = existsSync(pendingSourcesPath(dbPath))
    ? pendingSourcesPath(dbPath)
    : null
  /** Sets the staged folders aside with the staged database. */
  const setAsideFolders = (as: string) => {
    if (builtStaged) renameSync(builtStaged, `${builtDir}.${as}-${stamp}`)
    if (sourcesStaged) renameSync(sourcesStaged, `${sourcesDir}.${as}-${stamp}`)
  }
  if (live && now.getTime() - statSync(staged).mtimeMs > maxAgeMs) {
    const movedTo = `${dbPath}.restore-expired-${stamp}`
    renameSync(staged, movedTo)
    setAsideFolders("restore-expired")
    return { status: "expired", movedTo }
  }
  let info: DbFileInfo
  let courses: number | null = null
  try {
    info = checkDbFile(staged, options.migrationsFolder)
    if (builtStaged) courses = checkBuilt(builtStaged)
    // A WAL beside the staged file would be read as part of it once renamed.
    removeEmptySideFiles(staged)
    if (existsSync(`${staged}-wal`))
      throw new Error(`${staged}-wal is not empty; stage the backup again`)
    dealWithChats(staged, now)
  } catch (error) {
    if (!live) throw error // keep it to look at; see above
    const movedTo = `${dbPath}.restore-rejected-${stamp}`
    renameSync(staged, movedTo)
    setAsideFolders("restore-rejected")
    return { status: "rejected", movedTo, reason: message(error) }
  }

  let previous: string | null = null
  let previousError: string | null = null
  if (live) {
    // A move cut off before its main file moved left a `.moving` marker:
    // finish that one, so the main file joins the WAL already moved there.
    const resumed = halfMovedPrevious(dbPath)
    previous = resumed ?? `${dbPath}.pre-restore-${stamp}`
    // When resuming, the main file's real WAL was already moved, so a side
    // file at the live path belongs to some other open: set it aside before
    // SQLite can read it into the main file or it can replace the real one.
    if (resumed) setAsideSideFiles(dbPath, stamp)
    try {
      checkpoint(dbPath, options.busyTimeoutMs ?? 5000)
    } catch (error) {
      // Another process still has the file open: stop, or its later writes
      // would go to the renamed file and be lost.
      if (isLockError(error)) throw error
      // A corrupt or unreadable live database is what a restore is for. Keep
      // it as it is, with its side files, and restore anyway.
      previousError = message(error)
    }
    // Move the side files, then the main file, under a `.moving` marker that
    // lasts until the main file has moved: only a move with a marker is ever
    // resumed. After a checkpoint there are no side files; only a database
    // that could not be checkpointed still has them. Side files go first, so
    // the restored file is never paired with the old WAL. When resuming, a
    // side file already moved is the real one: a new one at the live path is
    // set aside as an orphan, never moved over it.
    writeFileSync(movingMarker(previous), "")
    for (const suffix of ["-wal", "-shm", ""]) {
      if (!existsSync(dbPath + suffix)) continue
      const target =
        suffix && existsSync(previous + suffix)
          ? `${dbPath}.orphan-${stamp}${suffix}`
          : previous + suffix
      renameSync(dbPath + suffix, target)
    }
    rmSync(movingMarker(previous), { force: true })
  }
  // The folders go just before the database, which stays staged until last:
  // a start cut off in between swaps in what is still staged next time.
  const swap = (from: string | null, to: string): string | null => {
    if (!from) return null
    let previous: string | null = null
    if (existsSync(to)) {
      previous = `${to}.pre-restore-${stamp}`
      renameSync(to, previous)
    }
    renameSync(from, to)
    return previous
  }
  const builtPrevious = builtDir ? swap(builtStaged, builtDir) : null
  const sourcesPrevious = swap(sourcesStaged, sourcesDir)
  // Never let a stray WAL from another database be read as the restored one's.
  setAsideSideFiles(dbPath, stamp)
  renameSync(staged, dbPath)
  return {
    status: "restored",
    info,
    previous,
    previousError,
    courses,
    builtPrevious,
    sourcesPrevious,
  }
}

/**
 * What a backup of v3.3 had going is not taken up again (v3.3 plan: Upgrade):
 * every chat is dealt with up to its last entry, notes that were not written
 * are dropped, and a review that ran is over. Done in the staged copy, before
 * it takes the database's place. An older backup is left to the migration.
 */
function dealWithChats(staged: string, now: Date): void {
  const { atime, mtime } = statSync(staged)
  const db = new Database(staged, { fileMustExist: true })
  try {
    const has = db
      .prepare("SELECT 1 FROM sqlite_master WHERE name = 'lesson_note'")
      .get()
    if (!has) return
    db.transaction(() => {
      db.exec(
        `UPDATE lesson SET noted_entry_id = coalesce(
           (SELECT max(id) FROM entry WHERE entry.lesson_id = lesson.id), 0)`
      )
      db.exec("DELETE FROM lesson_note WHERE written_at IS NULL")
      db.prepare("UPDATE review SET ended_at = ? WHERE ended_at IS NULL").run(
        now.getTime()
      )
    })()
  } finally {
    db.close()
  }
  // The age of a staged restore counts from when it was staged.
  utimesSync(staged, atime, mtime)
}

/**
 * Folds the WAL into the main file and removes the -wal and -shm files, so
 * the database is complete in one file. Throws if the WAL cannot be emptied.
 */
function checkpoint(dbPath: string, busyTimeoutMs: number): void {
  const db = new Database(dbPath, { fileMustExist: true })
  try {
    db.pragma(`busy_timeout = ${Math.max(0, Math.floor(busyTimeoutMs))}`)
    const [result] = db.pragma("wal_checkpoint(TRUNCATE)") as {
      busy: number
    }[]
    if (result && result.busy)
      throw Object.assign(
        new Error(`${dbPath} is in use; stop the other process first`),
        { code: "SQLITE_BUSY" }
      )
  } finally {
    db.close()
  }
  const wal = `${dbPath}-wal`
  if (existsSync(wal) && statSync(wal).size > 0)
    // Most likely another connection wrote after the checkpoint: in use.
    throw Object.assign(
      new Error(
        `Could not fold ${wal} into ${dbPath}; another process may have it open`
      ),
      { code: "SQLITE_BUSY" }
    )
  rmSync(wal, { force: true })
  rmSync(`${dbPath}-shm`, { force: true })
}

/** SQLite's busy and locked errors, including extended codes. */
function isLockError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return (
    typeof code === "string" &&
    (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED"))
  )
}

/** Renames `<db>-wal` and `<db>-shm`, if there, to `<db>.orphan-<stamp>-…`. */
function setAsideSideFiles(dbPath: string, stamp: string): void {
  for (const suffix of ["-wal", "-shm"])
    if (existsSync(dbPath + suffix))
      renameSync(dbPath + suffix, `${dbPath}.orphan-${stamp}${suffix}`)
}

/** `<previous>.moving`: present only while the live files are being moved. */
function movingMarker(previous: string): string {
  return `${previous}.moving`
}

/**
 * The `<db>.pre-restore-<stamp>` of a move that stopped before its main file
 * moved: its marker is there and its main file is not. A side file with no
 * marker (left when someone deleted only the main file) is never reused, so
 * the live database is never paired with another database's WAL. A marker
 * whose main file is there belongs to a move that finished, and is removed.
 */
function halfMovedPrevious(dbPath: string): string | null {
  const dir = dirname(resolve(dbPath))
  const prefix = `${basename(dbPath)}.pre-restore-`
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(prefix) || !name.endsWith(".moving")) continue
    const previous = join(dirname(dbPath), name.slice(0, -".moving".length))
    if (!existsSync(previous)) return previous
    rmSync(join(dir, name), { force: true })
  }
  return null
}

/** `plato-<UTC timestamp>.db`, for backups named by time. */
export function backupFileName(now: Date = new Date()): string {
  return `plato-${now.toISOString().replace(/[:.]/g, "-")}.db`
}

/** The time in a backup folder's name, `plato-<timestamp>`, or null (v1.6 D25). */
export function backupTimeOf(name: string): number | null {
  const m = /^plato-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(
    name
  )
  if (!m) return null
  const at = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`)
  return Number.isNaN(at) ? null : at
}

/** The name of a backup made at `at`: `plato-<timestamp>`, as `db:backup` names it. */
export function backupNameAt(at: number): string {
  return backupFileName(new Date(at)).replace(/\.db$/, "")
}

/**
 * Why `path` could not be read. Only SQLite's "not a database" error means the
 * file is not SQLite; others (such as a WAL database in a directory where a
 * read-only connection cannot create its -shm file) keep SQLite's message.
 */
function unreadable(path: string, error: unknown): string {
  const code = (error as { code?: string } | null)?.code
  if (code === "SQLITE_NOTADB")
    return `${path} is not a SQLite database: ${message(error)}`
  return `${path} could not be read (${code ?? "error"}): ${message(error)}. If it is a WAL database, copy it with its -wal file to a writable directory first`
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
