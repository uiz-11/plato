import {
  chmodSync,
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
import { dirname, join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  addFiles,
  EVERYTHING,
  LESSONS,
  PARTIAL_ID,
  partialRoot,
  publish,
  type Target,
} from "@/test/partial"

import { Workspace } from "../builder/workspace"
import { removeSources, saveSources } from "../builds/sources"
import { clearContentCache, loadCourseDir } from "../content/load"
import { validateCourse } from "../content/validate"
import { openDb, type Db } from "./client"
import {
  applyPendingRestore,
  backup,
  backupDb,
  pendingSourcesPath,
  RESTORE_MAX_AGE_MS,
  sourcesDirOf,
  stageRestore,
  type CopyStep,
} from "./files"
import { migrate, migrationsFolder } from "./migrate"
import { build, courseRequest } from "./schema"

// Source stores and partial courses in a backup (v1.2 T003; D22–D24).

const [first, second, withFigure] = LESSONS

let dir: string
let path: string
let db: Db
let built: string
let stores: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-stores-"))
  path = join(dir, "plato.db")
  db = openDb(path)
  migrate(db)
  built = join(dir, "built")
  stores = sourcesDirOf(path)
  db.insert(courseRequest).values({ id: "r", text: "t", createdAt: 1 }).run()
  db.insert(build)
    .values({
      id: "b",
      seq: 1,
      requestId: "r",
      origin: "app",
      state: "done",
      courseId: PARTIAL_ID,
      createdAt: 1,
      updatedAt: 1,
      finishedAt: 1,
    })
    .run()
})
afterEach(() => {
  clearContentCache()
  if (db.$client.open) db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const course = (root = built) => join(root, "courses", PARTIAL_ID)
const store = (root = stores) => join(root, PARTIAL_ID)

function write(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

/** Publishes the in-app course with `targets` built, and its store. */
function setUp(targets: Target[]) {
  const root = partialRoot(targets)
  cpSync(root, built, { recursive: true })
  rmSync(root, { recursive: true })
  write(
    join(built, "published.json"),
    JSON.stringify({
      courses: [
        {
          id: PARTIAL_ID,
          requestId: "r",
          publishedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    })
  )
  const ws = new Workspace(join(dir, "workspace"))
  ws.write(
    "stages/sources.json",
    JSON.stringify([
      { textPath: "sources/a.txt", notesPath: "sources/a.notes.md" },
    ])
  )
  ws.write("sources/a.txt", "Kept text.")
  ws.write("sources/a.notes.md", "Notes.")
  saveSources(stores, PARTIAL_ID, ws)
  for (const t of targets) if (t.kind === "lesson") passages(t.id)
}
const passages = (lesson: string) =>
  write(join(store(), "passages", `${lesson}.json`), "{}")

/** Publishes the rest of the course, which removes its store (D21). */
function complete(done: Target[]) {
  const listed = [...done]
  for (const t of EVERYTHING.filter((t) => !done.includes(t))) {
    listed.push(t)
    publish(built, t, listed)
  }
  removeSources(stores, PARTIAL_ID)
}

const files = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(root.length + 1))
    .sort()

const listed = (root: string) =>
  (
    JSON.parse(readFileSync(join(course(root), "built.json"), "utf8")) as {
      built: { id: string }[]
    }
  ).built.map((t) => t.id)

const errors = (root: string) =>
  validateCourse(PARTIAL_ID, { root, publish: true }).findings.filter(
    (f) => f.level === "error"
  )

const take = (onStep?: (step: CopyStep) => void) => {
  const dest = join(dir, "backup")
  const info = backup(path, built, dest, onStep)
  return {
    info,
    dest,
    built: join(dest, "built"),
    stores: join(dest, "course-sources"),
  }
}

/** Restores `from` and returns what the start did. */
function restore(from: string) {
  stageRestore(from, path, migrationsFolder, new Date(), built)
  db.$client.close()
  return applyPendingRestore(path, { migrationsFolder, builtDir: built })
}

describe("backing up a partial course", () => {
  it("carries the store, the built list and what it lists through a restore", () => {
    setUp([first, withFigure])
    mkdirSync(join(dir, "credentials"))
    writeFileSync(join(dir, "credentials", "reg.json"), '{"refresh_token":"x"}')
    const before = files(course())
    const copy = take()
    expect(copy.info).toMatchObject({ courses: 1, stores: 1 })
    expect(files(course(copy.built))).toEqual(before)
    expect(before).toContain("assets/paint-mixing.svg")
    expect(files(copy.dest).join()).not.toMatch(/credentials|reg\.json/)

    // A fresh volume.
    rmSync(built, { recursive: true })
    rmSync(stores, { recursive: true })
    expect(restore(copy.dest)).toMatchObject({ status: "restored" })
    expect(listed(built)).toEqual([first.id, withFigure.id])
    expect(files(store())).toEqual(
      [
        `passages/${withFigure.id}.json`,
        `passages/${first.id}.json`,
        "sources/a.notes.md",
        "sources/a.txt",
        "stages/sources.json",
      ].sort()
    )
    expect(errors(built)).toEqual([])
  })

  it("leaves out what a publication has written but not listed", () => {
    setUp([first])
    // `withFigure` is publishing: files, figure, audit and passages are in.
    addFiles(built, withFigure)
    passages(withFigure.id)
    const audit = join(course(), "_audit", `lesson-${withFigure.id}`)
    write(join(audit, "claims.yaml"), "claims: []\n")
    // An earlier failed build of it reported an error elsewhere (D10).
    write(join(audit, "errors-b9.yaml"), "errors: []\n")
    // Atomic writes in progress.
    write(join(course(), "_audit", `lesson-${first.id}`, ".tmp"), "")
    write(join(store(), "sources", ".a.txt.tmp"), "")

    const copy = take()
    const got = files(course(copy.built))
    expect(got.filter((f) => f.includes(withFigure.id))).toEqual([
      `_audit/lesson-${withFigure.id}/errors-b9.yaml`,
    ])
    expect(got).not.toContain("assets/paint-mixing.svg")
    expect(got.filter((f) => f.includes(".tmp"))).toEqual([])
    expect(files(store(copy.stores))).toEqual(
      [
        `passages/${first.id}.json`,
        "sources/a.notes.md",
        "sources/a.txt",
        "stages/sources.json",
      ].sort()
    )
  })

  it("includes the passages of a lesson published after the store was copied", () => {
    setUp([first])
    const copy = take((step) => {
      if (step !== "store copied") return
      passages(second.id)
      publish(built, second, [first, second])
    })
    expect(listed(copy.built)).toEqual([first.id, second.id])
    expect(files(store(copy.stores))).toContain(`passages/${second.id}.json`)
  })

  it.each<CopyStep>(["store found", "store copied", "list read"])(
    "takes the complete course without a store when the last part publishes (%s)",
    (at) => {
      setUp([first])
      const copy = take((step) => {
        if (step === at) complete([first])
      })
      expect(copy.info).toMatchObject({ stores: 0 })
      expect(existsSync(store(copy.stores))).toBe(false)
      expect(listed(copy.built)).toHaveLength(EVERYTHING.length)
      expect(errors(copy.built)).toEqual([])
    }
  )

  it("fails, leaving nothing, when a store that is there cannot be copied", () => {
    setUp([first])
    chmodSync(join(store(), "sources", "a.txt"), 0)
    expect(() => take()).toThrow(/EACCES|permission/i)
    expect(existsSync(join(dir, "backup"))).toBe(false)
  })

  it("fails when the stores cannot be reached, rather than leaving one out", () => {
    setUp([first])
    chmodSync(stores, 0)
    try {
      expect(() => take()).toThrow(/EACCES|permission/i)
    } finally {
      chmodSync(stores, 0o700)
    }
    expect(existsSync(join(dir, "backup"))).toBe(false)
  })

  it("refuses a built list that names a path outside the course", () => {
    setUp([first])
    write(
      join(course(), "built.json"),
      JSON.stringify({ built: [{ kind: "lesson", id: "../x" }] })
    )
    expect(() => take()).toThrow(/not a built list/)
  })
})

describe("restoring source stores", () => {
  /** A backup as v1.1 wrote it: no store folder, no partial course. */
  function v11Backup() {
    const dest = join(dir, "v11")
    mkdirSync(join(dest, "built", "courses", "tides"), { recursive: true })
    write(join(dest, "built", "courses", "tides", "course.yaml"), "id: tides\n")
    write(
      join(dest, "built", "published.json"),
      JSON.stringify({ courses: [{ id: "tides" }] })
    )
    backupDb(path, join(dest, "plato.db"))
    return dest
  }

  it("moves the live stores aside for a v1.1 backup, whose courses load", () => {
    setUp([first])
    const dest = join(dir, "v11")
    const root = "e2e/fixtures/content"
    cpSync(join(root, "courses", PARTIAL_ID), course(join(dest, "built")), {
      recursive: true,
    })
    write(
      join(dest, "built", "published.json"),
      JSON.stringify({ courses: [{ id: PARTIAL_ID }] })
    )
    backupDb(path, join(dest, "plato.db"))
    const result = restore(dest)
    expect(result).toMatchObject({ status: "restored", courses: 1 })
    expect(readdirSync(stores)).toEqual([])
    const previous = (result as { sourcesPrevious: string }).sourcesPrevious
    expect(previous).toMatch(/course-sources\.pre-restore-/)
    expect(readdirSync(previous)).toEqual([PARTIAL_ID])
    expect(loadCourseDir(course(), null, built).lessons).toHaveLength(4)
  })

  it("keeps the restored stores when a start stopped after their swap", () => {
    const dest = v11Backup()
    setUp([first])
    stageRestore(dest, path, migrationsFolder, new Date(), built)
    // The stores were swapped, then the start stopped.
    rmSync(stores, { recursive: true })
    renameSync(pendingSourcesPath(path), stores)
    write(join(store(), "marker"), "")
    db.$client.close()
    expect(
      applyPendingRestore(path, { migrationsFolder, builtDir: built })
    ).toMatchObject({ status: "restored", sourcesPrevious: null })
    expect(existsSync(join(store(), "marker"))).toBe(true)
  })

  it("keeps the stores for a lone database file, clearing staged ones", () => {
    setUp([first])
    mkdirSync(pendingSourcesPath(path))
    const file = join(dir, "v1.db")
    backupDb(path, file)
    expect(restore(file)).toMatchObject({ status: "restored" })
    expect(existsSync(pendingSourcesPath(path))).toBe(false)
    expect(readdirSync(stores)).toEqual([PARTIAL_ID])
  })

  it.each(["expired", "rejected"] as const)(
    "sets the staged stores aside with an %s restore",
    (status) => {
      setUp([first])
      const dest = v11Backup()
      const age = status === "expired" ? RESTORE_MAX_AGE_MS + 1000 : 0
      stageRestore(
        dest,
        path,
        migrationsFolder,
        new Date(Date.now() - age),
        built
      )
      if (status === "rejected")
        rmSync(join(`${built}.restore`, "courses"), { recursive: true })
      db.$client.close()
      expect(
        applyPendingRestore(path, { migrationsFolder, builtDir: built })
      ).toMatchObject({ status })
      expect(existsSync(pendingSourcesPath(path))).toBe(false)
      expect(
        readdirSync(dir).filter((n) =>
          n.startsWith(`course-sources.restore-${status}-`)
        )
      ).toHaveLength(1)
      expect(readdirSync(stores)).toEqual([PARTIAL_ID])
    }
  )
})
