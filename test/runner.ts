// A runner over a temporary database, catalog and workspace folder, with the
// builder's fixture model playing every task (tasks T006). For the runner,
// publication and event-stream tests only.

import { randomUUID } from "node:crypto"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { and, eq } from "drizzle-orm"

import type { BuilderModel } from "@/lib/builder/model"
import { Workspace } from "@/lib/builder/workspace"
import {
  ConnectionUnavailable,
  type UnavailableReason,
} from "@/lib/chatgpt/connection"
import { loadCourseDir, type CatalogRoots } from "@/lib/content/load"
import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import {
  BACKUP_BUILT,
  BACKUP_DB,
  BACKUP_SOURCES,
  sourcesDirOf,
} from "@/lib/db/files"
import { build, chatgptRegistration, courseRequest } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"
import {
  FixtureModel,
  fixturePage,
  type FixtureId,
  type Knobs,
} from "@/scripts/lib/builder-eval"

import { enqueueBuild } from "@/lib/builds/queue"
import { BuildRunner, type RunnerDeps } from "@/lib/builds/runner"

export const FIXTURES = join(process.cwd(), "e2e/fixtures/content")

/** The connection as the runner sees it: one active registration. */
export class FakeConnection {
  active: string | null = "r1"
  /** Why each registration is unusable, if it is. */
  readonly blocked = new Map<string, UnavailableReason>()

  assertUsable(registrationId: string): void {
    if (!this.active) throw new ConnectionUnavailable("not_connected")
    if (registrationId !== this.active)
      throw new ConnectionUnavailable("different_account")
    const why = this.blocked.get(registrationId)
    if (why) throw new ConnectionUnavailable(why)
  }
}

/** Runs before each model request; may throw or change the connection. */
export type ModelHook = (
  n: number,
  task: string,
  buildId: string,
  /** The call's abort signal. */
  signal?: AbortSignal
) => void | Promise<void>

export interface Harness {
  db: Db
  roots: CatalogRoots
  workspaces: string
  /** The source stores (v1.2 D20). */
  sources: string
  /** The database file, for `db:backup` (v1.2 FR-009). */
  dbPath: string
  conn: FakeConnection
  runner: BuildRunner
  /** Model requests so far, across every build. */
        calls.push({
          buildId: row.id,
          task,
          instructions: req.instructions ?? "",
          input: ((req as { input: { content?: unknown }[] }).input ?? [])
            .map((i) => (typeof i.content === "string" ? i.content : ""))
            .join("\n"),
        })
  /** Each model request's body as JSON, in the order of `calls` (v1.5 T005). */
  bodies: string[]
  hook: { fn: ModelHook | null }
  clock: { t: number }
  /** Adds a request for a fixture course and queues its build. */
  submit: (
    fixture: FixtureId,
    knobs?: Knobs,
    registrationId?: string
  ) => {
    requestId: string
    buildId: string
  }
  /** Plays `fixture` for a request queued some other way. */
  adopt: (requestId: string, fixture: FixtureId, knobs?: Knobs) => void
  /** A fresh runner on the same files, as after a restart. */
  restart: (deps?: Partial<RunnerDeps>) => BuildRunner
  /** Ticks until nothing can happen. */
  drain: (runner?: BuildRunner) => Promise<void>
  close: () => void
}

export function createHarness(
  deps: Partial<RunnerDeps> = {},
  /** A `db:backup` folder to start from, as after a restore (v1.2 FR-009). */
  restoreFrom?: string,
  /** A data folder a real restore filled (`plato.db`, `built/` and
   *  `course-sources/`): opened again here, as a restarted process does, and
   *  removed by `close`. */
  restoredDir?: string
): Harness {
  const t = restoredDir
    ? reopen(join(restoredDir, BACKUP_DB), restoredDir)
    : createTestDb(restoreFrom && join(restoreFrom, BACKUP_DB))
  const dir = mkdtempSync(join(tmpdir(), "plato-runner-"))
  const roots = {
    deployed: FIXTURES,
    built: restoredDir ? join(restoredDir, BACKUP_BUILT) : join(dir, "built"),
  }
  const workspaces = join(dir, "builds")
  // Where the backup script finds the stores: beside the database (D20).
  const sources = sourcesDirOf(t.path)
  if (restoreFrom && !restoredDir) {
    cpSync(join(restoreFrom, BACKUP_BUILT), roots.built, { recursive: true })
    cpSync(join(restoreFrom, BACKUP_SOURCES), sources, { recursive: true })
  }
  const conn = new FakeConnection()
  const clock = { t: Date.parse("2026-12-01T09:00:00Z") }
  const now = () => ++clock.t
  const calls: Harness["calls"] = []
  const bodies: string[] = []
  const hook: Harness["hook"] = { fn: null }
  const fixtures = new Map<string, { id: FixtureId; knobs: Knobs }>()

  for (const id of ["r1", "r2"])
    t.db
      .insert(chatgptRegistration)
      .values({
        id,
        clientId: `oaiapp_${id}`,
        subject: `user-${id}`,
        planUsage: true,
        createdAt: now(),
        updatedAt: now(),
      })
      .onConflictDoNothing()
      .run()

  /** The model for the build now running, as a fresh process would make it. */
  const model = (): BuilderModel => {
    const row = t.db
      .select({
        id: build.id,
        requestId: build.requestId,
        kind: build.targetKind,
        targetId: build.targetId,
        courseId: build.courseId,
      })
      .from(build)
      .where(and(eq(build.origin, "app"), eq(build.state, "building")))
      .get()!
    const f = fixtures.get(row.requestId)!
    // A lesson or checkpoint build plays its part of the fixture (v1.2 T006).
    const part =
      (row.kind === "lesson" || row.kind === "checkpoint") && row.targetId
        ? {
            kind: row.kind,
            id: row.targetId,
            built: listedParts(roots.built, row.courseId!),
          }
        : undefined
    const fixture = loadCourseDir(
      join(FIXTURES, "courses", f.id),
      null,
      FIXTURES
    )
    const inner = new FixtureModel(
      fixture,
      new Workspace(join(workspaces, row.id)),
      row.requestId,
      part ? { ...f.knobs, part } : f.knobs
    )
    return {
      webSearch: false,
      async respond(task, req, opts) {
        const registrationId = t.db
          .select({ r: build.registrationId })
          .from(build)
          .where(eq(build.id, row.id))
          .get()!.r!
        // As the real connection does before every request (FR-006).
        conn.assertUsable(registrationId)
        calls.push({
          buildId: row.id,
          task,
          instructions: req.instructions ?? "",
          input: ((req as { input: { content?: unknown }[] }).input ?? [])
            .map((i) => (typeof i.content === "string" ? i.content : ""))
            .join("\n"),
        })
        bodies.push(JSON.stringify(req))
        await hook.fn?.(calls.length, task, row.id, opts?.signal)
        opts?.signal?.throwIfAborted()
        return inner.respond(task, req as { input: Record<string, unknown>[] })
      },
    }
  }

  const make = (extra: Partial<RunnerDeps> = {}) =>
    new BuildRunner({
      db: t.db,
      connection: conn,
      model,
      roots,
      workspaces,
      sources,
      now,
      fetchPage: async (url) => fixturePage(url),
      displayCheck: async () => ({ failures: [] }),
      sleep: async (ms) => {
        clock.t += ms
      },
      ...deps,
      ...extra,
    })

  const h: Harness = {
    db: t.db,
    roots,
    workspaces,
    sources,
    dbPath: t.path,
    conn,
    runner: make(),
    calls,
    bodies,
    hook,
    clock,
    submit(fixture, knobs = {}, registrationId = "r1") {
      const requestId = randomUUID()
      t.db
        .insert(courseRequest)
        .values({
          id: requestId,
          text: `Teach me about ${fixture}`,
          createdAt: now(),
        })
        .run()
      fixtures.set(requestId, { id: fixture, knobs })
      const buildId = enqueueBuild(t.db, { requestId, registrationId }, now())
      return { requestId, buildId }
    },
    adopt(requestId, fixture, knobs = {}) {
      fixtures.set(requestId, { id: fixture, knobs })
    },
    restart(extra) {
      h.runner = make(extra)
      return h.runner
    },
    async drain(runner = h.runner) {
      for (let i = 0; i < 100; i++) if (!(await runner.tick())) return
      throw new Error("The queue never settled")
    },
    close() {
      t.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
  return h
}

/** The database of a restored data folder, opened afresh. */
function reopen(path: string, folder: string) {
  const db = openDb(path)
  migrate(db)
  return {
    db,
    path,
    close() {
      db.$client.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** The ids `built.json` of a built course lists. */
function listedParts(builtRoot: string, courseId: string): string[] {
  const file = join(builtRoot, "courses", courseId, "built.json")
  if (!existsSync(file)) return []
  return (
    JSON.parse(readFileSync(file, "utf8")) as { built: { id: string }[] }
  ).built.map((t) => t.id)
}
