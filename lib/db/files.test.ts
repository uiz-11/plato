import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { builtContentRoot } from "./files"
import { openDb, type Db } from "./client"
import {
  applyPendingRestore,
  backup,
  backupDb,
  builtDirOf,
  checkDbFile,
  pendingBuiltPath,
  pendingRestorePath,
  RESTORE_MAX_AGE_MS,
  stageRestore,
} from "./files"
import { migrate, migrationsFolder } from "./migrate"

let dir: string
let path: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-files-"))
  path = join(dir, "plato.db")
  db = openDb(path)
  migrate(db)
})
afterEach(() => {
  if (db.$client.open) db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

// The course tables left schema.ts in v2 (T012); a v1.6 database still has
// them, so these tests write and read them with SQL.
const addRequest = (d: Db, id: string) =>
  d.$client
    .prepare(
      "INSERT INTO course_request (id, text, created_at) VALUES (?, ?, 1)"
    )
    .run(id, id)
const requestIds = (p: string) => {
  const d = openDb(p)
  try {
    return d.$client
      .prepare("SELECT id FROM course_request")
      .pluck()
      .all() as string[]
  } finally {
    d.$client.close()
  }
}

describe("backupDb", () => {
  it("copies a live WAL database, including uncheckpointed writes", () => {
    addRequest(db, "a")
    expect(existsSync(`${path}-wal`)).toBe(true)
    const dest = join(dir, "backups", "b.db")
    const info = backupDb(path, dest)
    expect(info.requests).toBe(1)
    expect(info.migrations).toBeGreaterThan(0)
    expect(requestIds(dest)).toEqual(["a"])
  })

  it("removes a copy that fails its check", () => {
    const other = join(dir, "other.db")
    openDb(other).$client.exec("CREATE TABLE x (y)")
    const dest = join(dir, "b.db")
    expect(() => backupDb(other, dest)).toThrow(/not a Plato database/)
    expect(existsSync(dest)).toBe(false)
  })

  it("refuses to overwrite or to back up a missing file", () => {
    const dest = join(dir, "b.db")
    backupDb(path, dest)
    expect(() => backupDb(path, dest)).toThrow(/already exists/)
    expect(() => backupDb(join(dir, "none.db"), join(dir, "c.db"))).toThrow(
      /No database/
    )
  })
})

describe("checkDbFile", () => {
  it("rejects files that are not Plato databases", () => {
    const junk = join(dir, "junk.db")
    writeFileSync(junk, "not sqlite at all, just some text that is long enough")
    expect(() => checkDbFile(junk)).toThrow(/not a SQLite database/)
    const empty = join(dir, "other.db")
    openDb(empty).$client.exec("CREATE TABLE x (y)")
    expect(() => checkDbFile(empty)).toThrow(/not a Plato database/)
    expect(() => checkDbFile(join(dir, "missing.db"))).toThrow(/does not exist/)
  })
  it("accepts a v1.6 file (course_request) and a v2 file (subject, no course_request), and nothing else (v2 D48)", () => {
    const v16 = join(dir, "v16.db")
    cpSync(join(process.cwd(), "test/fixtures/v1.6/plato.db"), v16)
    expect(checkDbFile(v16).migrations).toBe(12)
    expect(checkDbFile(v16).requests).toBe(3)
    // v2's: the course tables gone, subject there.
    const v2 = join(dir, "v2.db")
    backupDb(path, v2)
    const raw = new Database(v2)
    for (const t of [
      "course_request",
      "build_activity",
      "build_notice",
      "build_stage",
      "build_step",
      "build",
    ])
      raw.exec(`DROP TABLE IF EXISTS ${t}`)
    raw.close()
    expect(checkDbFile(v2)).toMatchObject({ requests: 0, attempts: 0 })
    // Neither: refused, naming what is wanted.
    const neither = join(dir, "neither.db")
    backupDb(path, neither)
    const n = new Database(neither)
    n.exec(
      "PRAGMA foreign_keys = OFF; DROP TABLE course_request; DROP TABLE subject"
    )
    n.close()
    expect(() => checkDbFile(neither)).toThrow(
      /no course_request or subject table/
    )
    // Still needs settings and the migrations table.
    for (const t of ["settings", "__drizzle_migrations"]) {
      const f = join(dir, `no-${t}.db`)
      backupDb(path, f)
      const d = new Database(f)
      d.exec(`PRAGMA foreign_keys = OFF; DROP TABLE ${t}`)
      d.close()
      expect(() => checkDbFile(f), t).toThrow(new RegExp(`no ${t}`))
    }
  })
  it("backs up and restores a v1.6 file and a v2 file with db:backup's and db:restore's functions", () => {
    for (const kind of ["v16", "v2"]) {
      const src = join(dir, `${kind}-live.db`)
      if (kind === "v16")
        cpSync(join(process.cwd(), "test/fixtures/v1.6/plato.db"), src)
      else {
        backupDb(path, src)
        const d = new Database(src)
        d.exec(
          "DROP TABLE build_activity; DROP TABLE build_notice; DROP TABLE build_stage; DROP TABLE build_step; DROP TABLE build; DROP TABLE course_request"
        )
        d.close()
      }
      const copy = join(dir, `${kind}-copy.db`)
      expect(backupDb(src, copy).migrations).toBe(checkDbFile(src).migrations)
      const staged = stageRestore(
        copy,
        src,
        kind === "v16" ? undefined : migrationsFolder
      )
      expect(existsSync(staged.staged)).toBe(true)
      const r = applyPendingRestore(src)
      expect(r?.status, kind).toBe("restored")
    }
  })
})

describe("restore", () => {
  it("stages a backup and swaps it in at the next start", () => {
    addRequest(db, "kept")
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    addRequest(db, "after-backup")
    db.$client.close() // the server stops

    const { staged } = stageRestore(backup, path, migrationsFolder)
    expect(staged).toBe(pendingRestorePath(path))

    const now = new Date(Date.now() + 1000)
    const result = applyPendingRestore(path, { migrationsFolder, now })
    if (result?.status !== "restored") throw new Error("not restored")
    expect(result.info.requests).toBe(1)
    const stamp = now.toISOString().replace(/[:.]/g, "-")
    expect(result.previous).toBe(`${path}.pre-restore-${stamp}`)
    expect(existsSync(staged)).toBe(false)
    expect(existsSync(`${path}-wal`)).toBe(false)
    expect(requestIds(path)).toEqual(["kept"])
    // The database it replaced is kept whole in one file: its WAL was folded in.
    expect(existsSync(`${result.previous}-wal`)).toBe(false)
    expect(requestIds(result.previous!).sort()).toEqual([
      "after-backup",
      "kept",
    ])
    // Nothing staged: nothing happens.
    expect(applyPendingRestore(path)).toBeNull()
  })

  it("finishes a swap that stopped after the live file was moved", () => {
    const backup = join(dir, "b.db")
    addRequest(db, "x")
    backupDb(path, backup)
    db.$client.close()
    stageRestore(backup, path)
    renameSync(path, `${path}.pre-restore-earlier`)
    rmSync(`${path}-wal`, { force: true })
    rmSync(`${path}-shm`, { force: true })
    const result = applyPendingRestore(path)
    expect(result).toMatchObject({ status: "restored", previous: null })
    expect(requestIds(path)).toEqual(["x"])
  })

  it("restores over a corrupt live database, keeping it as it was", () => {
    const backup = join(dir, "b.db")
    addRequest(db, "good")
    backupDb(path, backup)
    db.$client.close()
    writeFileSync(path, "this is no longer a database, just bytes on disk")
    writeFileSync(`${path}-wal`, "a stray wal")
    stageRestore(backup, path, migrationsFolder)
    const result = applyPendingRestore(path, { migrationsFolder })
    if (result?.status !== "restored") throw new Error("not restored")
    expect(result.previousError).toBeTruthy()
    expect(requestIds(path)).toEqual(["good"])
    // The stray WAL never meets the restored file. (SQLite drops a WAL with
    // an invalid header itself, so this one is not kept.)
    expect(existsSync(`${path}-wal`)).toBe(false)
    expect(existsSync(result.previous!)).toBe(true)
  })

  it("stops, moving nothing, while another process has the database open", () => {
    const backup = join(dir, "b.db")
    addRequest(db, "live")
    backupDb(path, backup)
    stageRestore(backup, path)
    // `db` stays open: hold the write lock, as a running server mid-write would.
    db.$client.exec("BEGIN EXCLUSIVE")
    expect(() => applyPendingRestore(path, { busyTimeoutMs: 50 })).toThrow(
      expect.objectContaining({ code: expect.stringMatching(/^SQLITE_BUSY/) })
    )
    db.$client.exec("ROLLBACK")
    expect(existsSync(path)).toBe(true)
    expect(existsSync(pendingRestorePath(path))).toBe(true)
    expect(requestIds(path)).toEqual(["live"])
  })

  it("finishes a move that stopped after the old WAL moved", () => {
    // A live database with data still in its WAL, copied while open.
    db.$client.pragma("wal_autocheckpoint = 0")
    addRequest(db, "in-wal")
    const snapshot = join(dir, "snap.db")
    copyFileSync(path, snapshot)
    copyFileSync(`${path}-wal`, `${snapshot}-wal`)
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    db.$client.close()
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true })
    stageRestore(backup, path)
    // The crash: the WAL moved under the first stamp, the main file did not.
    const earlier = `${path}.pre-restore-earlier`
    copyFileSync(snapshot, path)
    copyFileSync(`${snapshot}-wal`, `${earlier}-wal`)
    writeFileSync(`${earlier}.moving`, "")

    const result = applyPendingRestore(path)
    if (result?.status !== "restored") throw new Error("not restored")
    expect(result.previous).toBe(earlier)
    // Main file and WAL are back together: the row in the WAL is readable.
    expect(requestIds(earlier)).toEqual(["in-wal"])
    expect(existsSync(`${earlier}.moving`)).toBe(false)
  })

  it("keeps the moved WAL when resuming, setting a new one aside", () => {
    db.$client.pragma("wal_autocheckpoint = 0")
    addRequest(db, "in-wal")
    const snapshot = join(dir, "snap.db")
    copyFileSync(path, snapshot)
    copyFileSync(`${path}-wal`, `${snapshot}-wal`)
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    db.$client.close()
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true })
    stageRestore(backup, path)
    const earlier = `${path}.pre-restore-earlier`
    // The live main file is now corrupt, and a new WAL sits beside it.
    writeFileSync(path, "corrupt corrupt corrupt corrupt corrupt corrupt")
    writeFileSync(`${path}-wal`, "a new wal that must not replace the real one")
    copyFileSync(`${snapshot}-wal`, `${earlier}-wal`)
    writeFileSync(`${earlier}.moving`, "")
    const realWal = readFileSync(`${earlier}-wal`)

    const result = applyPendingRestore(path)
    if (result?.status !== "restored") throw new Error("not restored")
    expect(result.previous).toBe(earlier)
    expect(readFileSync(`${earlier}-wal`).equals(realWal)).toBe(true)
    expect(readdirSync(dir).some((f) => /\.orphan-.*-wal$/.test(f))).toBe(true)
  })

  it("never pairs the live database with a leftover WAL from cleanup", () => {
    const backup = join(dir, "b.db")
    addRequest(db, "live")
    backupDb(path, backup)
    db.$client.close()
    // Someone deleted an old pre-restore file but not its WAL.
    const old = `${path}.pre-restore-old`
    writeFileSync(`${old}-wal`, "an unrelated wal")
    stageRestore(backup, path)
    const result = applyPendingRestore(path)
    if (result?.status !== "restored") throw new Error("not restored")
    expect(result.previous).not.toBe(old)
    expect(requestIds(result.previous!)).toEqual(["live"])
  })

  it("drops the marker of a move that finished", () => {
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    db.$client.close()
    const done = `${path}.pre-restore-done`
    copyFileSync(backup, done)
    writeFileSync(`${done}.moving`, "")
    stageRestore(backup, path)
    const result = applyPendingRestore(path)
    if (result?.status !== "restored") throw new Error("not restored")
    expect(result.previous).not.toBe(done)
    expect(existsSync(`${done}.moving`)).toBe(false)
  })

  it("applies a staged file of any age when there is no live database", () => {
    const backup = join(dir, "b.db")
    addRequest(db, "only-copy")
    backupDb(path, backup)
    db.$client.close()
    const staged = new Date("2026-01-01T00:00:00Z")
    stageRestore(backup, path, undefined, staged)
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true })
    const result = applyPendingRestore(path, {
      now: new Date(staged.getTime() + 10 * RESTORE_MAX_AGE_MS),
    })
    expect(result?.status).toBe("restored")
    expect(requestIds(path)).toEqual(["only-copy"])
  })

  it("keeps a bad staged file, and throws, when there is no live database", () => {
    db.$client.close()
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true })
    writeFileSync(pendingRestorePath(path), "garbage garbage garbage garbage")
    expect(() => applyPendingRestore(path)).toThrow(/not a SQLite database/)
    expect(existsSync(pendingRestorePath(path))).toBe(true)
  })

  it("ignores a staged restore older than an hour", () => {
    addRequest(db, "live")
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    addRequest(db, "newer")
    db.$client.close()
    const staged = new Date("2026-01-01T00:00:00Z")
    stageRestore(backup, path, undefined, staged)
    const result = applyPendingRestore(path, {
      now: new Date(staged.getTime() + RESTORE_MAX_AGE_MS + 1),
    })
    expect(result).toMatchObject({ status: "expired" })
    if (result?.status !== "expired") return
    expect(existsSync(result.movedTo)).toBe(true)
    expect(existsSync(pendingRestorePath(path))).toBe(false)
    expect(requestIds(path).sort()).toEqual(["live", "newer"])
  })

  it("sets a bad staged file aside and keeps the live database", () => {
    addRequest(db, "live")
    db.$client.close()
    writeFileSync(pendingRestorePath(path), "garbage garbage garbage garbage")
    const result = applyPendingRestore(path)
    expect(result).toMatchObject({ status: "rejected" })
    if (result?.status !== "rejected") return
    expect(result.reason).toMatch(/not a SQLite database/)
    expect(existsSync(result.movedTo)).toBe(true)
    expect(existsSync(pendingRestorePath(path))).toBe(false)
    expect(requestIds(path)).toEqual(["live"])
  })

  it("undoes a restore by staging the pre-restore file", () => {
    addRequest(db, "first")
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    addRequest(db, "second")
    db.$client.close()
    stageRestore(backup, path, migrationsFolder)
    const done = applyPendingRestore(path, { migrationsFolder })
    if (done?.status !== "restored") throw new Error("not restored")
    // The pre-restore file is a WAL-mode database; staging it must work too.
    stageRestore(done.previous!, path, migrationsFolder)
    expect(existsSync(`${pendingRestorePath(path)}-wal`)).toBe(false)
    const undone = applyPendingRestore(path, { migrationsFolder })
    expect(undone?.status).toBe("restored")
    expect(requestIds(path).sort()).toEqual(["first", "second"])
  })

  it("refuses a backup from a newer version of Plato", () => {
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    const b = openDb(backup)
    b.$client
      .prepare(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('future', ?)"
      )
      .run(Date.UTC(2100, 0, 1))
    b.$client.close()
    expect(() => stageRestore(backup, path, migrationsFolder)).toThrow(
      /newer version of Plato/
    )
    // Staged anyway (by an older script, say): set aside at start-up.
    stageRestore(backup, path)
    expect(applyPendingRestore(path, { migrationsFolder })).toMatchObject({
      status: "rejected",
      reason: expect.stringMatching(/newer version/),
    })
    // Without the folder (an older caller) the check is skipped.
    expect(() => checkDbFile(backup)).not.toThrow()
  })

  it("refuses to stage the live file or a bad backup", () => {
    expect(() => stageRestore(path, path)).toThrow(/live database itself/)
    const backup = join(dir, "b.db")
    backupDb(path, backup)
    stageRestore(backup, path)
    expect(() => stageRestore(pendingRestorePath(path), path)).toThrow(
      /staged file itself/
    )
    expect(existsSync(pendingRestorePath(path))).toBe(true)
    rmSync(pendingRestorePath(path))
    expect(() => stageRestore(join(dir, "none.db"), path)).toThrow(
      /does not exist/
    )
    expect(existsSync(pendingRestorePath(path))).toBe(false)
  })
})

describe("db:backup and db:restore", () => {
  // The scripts run with plain `node` in the image (type stripping).
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, [join("scripts", script), ...args], {
      env: { ...process.env, PLATO_DB_PATH: path },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    })

  it("back up to backups/ and stage a restore", () => {
    addRequest(db, "x")
    const out = run("db-backup.ts")
    const match = out.match(/to (\S+backups\/plato-[^\s.]+)\n/)
    expect(match).not.toBeNull()
    expect(out).toContain("1 requests")
    expect(out).toContain("0 built courses")
    expect(run("db-restore.ts", match![1])).toContain("Restart the server")
    // Staged now, not at the backup's time, and with the migrations checked.
    expect(existsSync(pendingRestorePath(path))).toBe(true)
    expect(existsSync(pendingBuiltPath(join(dir, "built")))).toBe(true)
    db.$client.close()
    const result = applyPendingRestore(path, {
      migrationsFolder,
      builtDir: join(dir, "built"),
    })
    expect(result).toMatchObject({ status: "restored", courses: 0 })
  })

  it("restore a v1 backup file, keeping the built catalog", () => {
    const file = join(dir, "v1.db")
    backupDb(path, file)
    expect(run("db-restore.ts", file)).toContain(
      "no built catalog, so the current one stays"
    )
  })

  it("fail with a message", () => {
    expect(() => run("db-restore.ts", join(dir, "none.db"))).toThrow(
      /Restore failed: .*does not exist/
    )
  })
})

describe("backup folders (T013)", () => {
  const built = () => join(dir, "built")
  const ids = (root: string) =>
    (
      JSON.parse(readFileSync(join(root, "published.json"), "utf8")) as {
        courses: { id: string }[]
      }
    ).courses.map((c) => c.id)
  /** A published built course: its folder and its manifest entry. */
  const publish = (root: string, ...courseIds: string[]) => {
    for (const id of courseIds) {
      mkdirSync(join(root, "courses", id), { recursive: true })
      writeFileSync(join(root, "courses", id, "course.yaml"), `id: ${id}\n`)
    }
    writeFileSync(
      join(root, "published.json"),
      JSON.stringify({
        courses: courseIds.map((id) => ({
          id,
          requestId: "r",
          publishedAt: "2026-12-01T00:00:00.000Z",
        })),
      })
    )
  }
  let seq = 0
  const addBuild = (
    state: "done" | "building" | "paused" | "queued",
    courseId?: string
  ) => {
    const id = `b${++seq}`
    addRequest(db, `req-${id}`)
    db.$client
      .prepare(
        "INSERT INTO build (id, seq, request_id, origin, state, created_at, updated_at, pause_reason, course_id, finished_at) VALUES (?, ?, ?, 'app', ?, ?, ?, ?, ?, ?)"
      )
      .run(
        id,
        seq,
        `req-${id}`,
        state,
        seq,
        seq,
        state === "paused" ? "usage_limit" : null,
        state === "done" ? courseId : null,
        state === "done" ? seq : null
      )
    return id
  }
  /** Every file under `root`, relative. */
  const files = (root: string): string[] =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name).slice(root.length + 1))
      .sort()

  it("keeps Done builds and their courses, and leaves out credentials and unfinished work", () => {
    addBuild("done", "tides-7f3k")
    const running = addBuild("building")
    addBuild("paused")
    db.$client
      .prepare(
        "INSERT INTO build_activity (build_id, at, kind, message) VALUES (?, 1, 'step', 'UNFINISHED-WORK-MARKER')"
      )
      .run(running)
    // `waves-2b9q` committed to the manifest while its build was still at
    // Publish when the database was copied: it stays out with its build.
    publish(built(), "tides-7f3k", "waves-2b9q")
    mkdirSync(join(dir, "credentials"))
    writeFileSync(join(dir, "credentials", "reg.json"), '{"refresh_token":"x"}')

    const dest = join(dir, "backups", "b")
    expect(backup(path, built(), dest)).toMatchObject({ courses: 1 })
    expect(files(dest)).toEqual([
      "built/courses/tides-7f3k/course.yaml",
      "built/published.json",
      "plato.db",
    ])
    expect(ids(join(dest, "built"))).toEqual(["tides-7f3k"])
    const copy = openDb(join(dest, "plato.db"))
    try {
      const rows = (q: string) => copy.$client.prepare(q).all()
      expect(rows("SELECT state FROM build")).toEqual([{ state: "done" }])
      expect(rows("SELECT id FROM build_activity")).toEqual([])
    } finally {
      copy.$client.close()
    }
    // Vacuumed: no freed page still holds the unfinished build.
    expect(
      readFileSync(join(dest, "plato.db")).includes("UNFINISHED-WORK-MARKER")
    ).toBe(false)
  })

  it("writes an empty catalog when nothing was built, and refuses to overwrite", () => {
    const dest = join(dir, "b")
    expect(backup(path, built(), dest)).toMatchObject({ courses: 0 })
    expect(ids(join(dest, "built"))).toEqual([])
    expect(() => backup(path, built(), dest)).toThrow(/already exists/)
  })

  it("restores the database and the built catalog onto a fresh volume", () => {
    addRequest(db, "kept")
    addBuild("done", "tides-7f3k")
    publish(built(), "tides-7f3k")
    const dest = join(dir, "off-host", "b")
    backup(path, built(), dest)
    // A fresh volume: no database, catalog or credentials yet.
    db.$client.close()
    const fresh = join(dir, "fresh")
    mkdirSync(fresh)
    const freshDb = join(fresh, "plato.db")
    const freshBuilt = join(fresh, "built")
    expect(
      stageRestore(dest, freshDb, migrationsFolder, new Date(), freshBuilt)
    ).toMatchObject({ courses: 1 })
    expect(
      applyPendingRestore(freshDb, { migrationsFolder, builtDir: freshBuilt })
    ).toMatchObject({ status: "restored", courses: 1, builtPrevious: null })
    expect(requestIds(freshDb)).toContain("kept")
    expect(ids(freshBuilt)).toEqual(["tides-7f3k"])
    expect(existsSync(join(freshBuilt, "courses", "tides-7f3k"))).toBe(true)
    expect(readdirSync(fresh).sort()).toEqual([
      "built",
      "course-sources",
      "plato.db",
    ])
  })

  it("moves the live catalog aside with the database", () => {
    const dest = join(dir, "b")
    backup(path, built(), dest)
    publish(built(), "later-1a2b")
    stageRestore(dest, path, migrationsFolder, new Date(), built())
    db.$client.close()
    const result = applyPendingRestore(path, {
      migrationsFolder,
      builtDir: built(),
    })
    expect(result).toMatchObject({ status: "restored", courses: 0 })
    const previous = (result as { builtPrevious: string }).builtPrevious
    expect(previous).toMatch(/built\.pre-restore-/)
    expect(ids(previous)).toEqual(["later-1a2b"])
    expect(ids(built())).toEqual([])
  })

  it("finishes the database when a start stopped after the catalog swap", () => {
    const dest = join(dir, "b")
    backup(path, built(), dest)
    stageRestore(dest, path, migrationsFolder, new Date(), built())
    // The catalog was swapped, then the start stopped.
    renameSync(pendingBuiltPath(built()), built())
    db.$client.close()
    expect(
      applyPendingRestore(path, { migrationsFolder, builtDir: built() })
    ).toMatchObject({ status: "restored", courses: null })
  })

  it("sets an expired or broken staged catalog aside with its database", () => {
    const dest = join(dir, "b")
    publish(built(), "tides-7f3k")
    addBuild("done", "tides-7f3k")
    backup(path, built(), dest)
    db.$client.close()
    const staged = new Date(Date.now() - RESTORE_MAX_AGE_MS - 1000)
    stageRestore(dest, path, migrationsFolder, staged, built())
    expect(
      applyPendingRestore(path, { migrationsFolder, builtDir: built() })
    ).toMatchObject({ status: "expired" })
    expect(existsSync(pendingBuiltPath(built()))).toBe(false)
    expect(
      readdirSync(dir).filter((n) => n.startsWith("built.restore-expired-"))
    ).toHaveLength(1)

    stageRestore(dest, path, migrationsFolder, new Date(), built())
    rmSync(join(pendingBuiltPath(built()), "courses", "tides-7f3k"), {
      recursive: true,
    })
    expect(
      applyPendingRestore(path, { migrationsFolder, builtDir: built() })
    ).toMatchObject({
      status: "rejected",
      reason: expect.stringMatching(/missing the course folder of tides-7f3k/),
    })
    expect(
      readdirSync(dir).filter((n) => n.startsWith("built.restore-rejected-"))
    ).toHaveLength(1)
    expect(ids(built())).toEqual(["tides-7f3k"])
  })

  it("refuses to stage a folder with a broken catalog, and clears a stale one", () => {
    const dest = join(dir, "b")
    backup(path, built(), dest)
    writeFileSync(join(dest, "built", "published.json"), "{")
    expect(() =>
      stageRestore(dest, path, migrationsFolder, new Date(), built())
    ).toThrow(/not valid JSON/)
    expect(existsSync(pendingRestorePath(path))).toBe(false)
    // A v1 database file stages alone, clearing a catalog left staged.
    mkdirSync(pendingBuiltPath(built()), { recursive: true })
    const file = join(dir, "v1.db")
    backupDb(path, file)
    expect(
      stageRestore(file, path, migrationsFolder, new Date(), built())
    ).toMatchObject({ courses: null })
    expect(existsSync(pendingBuiltPath(built()))).toBe(false)
  })

  it("finds the built catalog where the app publishes it", () => {
    for (const env of [
      { PLATO_DB_PATH: "/data/plato.db" },
      { PLATO_DB_PATH: "/data/plato.db", PLATO_BUILT_DIR: "/courses" },
      {},
    ])
      expect(builtDirOf(env)).toBe(builtContentRoot(env))
  })
})
