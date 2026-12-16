import "server-only"

import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"

import { eq } from "drizzle-orm"

import type { DeleteDeps } from "@/lib/courses/delete"
import { connectionModel, type BuilderModel } from "@/lib/builder/model"
import { getChatGPT } from "@/lib/chatgpt/app"
import { now } from "@/lib/clock"
import { catalogPublished, catalogRoots, getCourse } from "@/lib/content/load"
import { dbPath, getDb } from "@/lib/db/client"
import { backupRunning, checkMs, getDailyBackup } from "@/lib/db/daily-backup"
import { build } from "@/lib/db/schema"
import { sourcesDirOf } from "@/lib/db/files"
import {
  FixtureModel,
  fixturePage,
  loadFixture,
} from "@/scripts/lib/builder-fixture"

import { passGate } from "./builder-gate"
import { appDisplayCheck } from "./display"
import { builderFixture } from "./fixture-hook"
import type { EditDeps } from "./edit"
import type { ActionDeps } from "./requests"
import { BuildRunner, type RunnerDeps } from "./runner"
import { platoFolderOf } from "./upgrade"

// The app's one build runner (plan: Queue, checkpoints, and recovery), kept on
// globalThis so dev reloads and separately bundled routes and actions share
// it. `instrumentation.ts` starts it after migrations.

const g = globalThis as { __platoRunner?: BuildRunner; __platoBootAt?: number }

/** When this process started: older notice claims belong to a dead stream. */
export const bootAt = (g.__platoBootAt ??= Date.now())

/** Build workspaces: on the database's volume, never in a backup. */
export function workspacesDir(
  env: Record<string, string | undefined> = process.env
): string {
  return join(dirname(resolve(dbPath(env))), "builds")
}

export function getRunner(): BuildRunner {
  g.__platoRunner ??= new BuildRunner({
    db: getDb(),
    connection: getChatGPT(),
    model: (registrationId, { webSearch }) =>
      connectionModel(getChatGPT(), registrationId, webSearch),
    roots: catalogRoots(),
    workspaces: workspacesDir(),
    sources: sourcesDirOf(dbPath()),
    now,
    displayCheck: appDisplayCheck(),
    ...serviceUpgrade(),
    ...fixtureBuilder(),
  })
  return g.__platoRunner
}

/** In the always-on service, a staged upgrade ends the process (D12). */
function serviceUpgrade(): Partial<RunnerDeps> {
  if (process.env.PLATO_SERVICE !== "1") return {}
  return {
    upgrade: {
      folder: platoFolderOf(dbPath()),
      exit: (c) => process.exit(c),
      backupRunning,
    },
  }
}

/** Test hooks only: build from an e2e fixture instead of ChatGPT. */
function fixtureBuilder(): Partial<RunnerDeps> {
  const id = builderFixture()
  if (!id) return {}
  return {
    model: (_registrationId, { build: b }): BuilderModel => {
      const m = new FixtureModel(
        loadFixture(id),
        b.workspace,
        b.requestId,
        fixturePart(b.workspace)
      )
      // e2e can hold or fail a call (builder-gate.ts, v1.4 T006).
      return {
        webSearch: m.webSearch,
        respond: async (task, req, opts) => {
          await passGate(task, opts?.signal)
          logCall(b.workspace.root, task)
          return m.respond(task, req)
        },
      }
    },
    fetchPage: async (url) => fixturePage(url),
  }
}

/**
 * Test hooks only: with `PLATO_BUILDER_CALL_LOG` set, each fixture call is
 * appended to that file as `<release> <build id> <task>`, the release being the
 * folder the server runs in, so a test can read the calls across a restart,
 * which clears the server's memory, and which release made each (v1.6 D23).
 */
function logCall(workspaceRoot: string, task: string) {
  const file = process.env.PLATO_BUILDER_CALL_LOG
  if (file)
    appendFileSync(
      file,
      `${basename(process.cwd())} ${basename(workspaceRoot)} ${task}\n`
    )
}

/** A lesson or checkpoint build plays its part of the fixture (v1.2 T006). */
function fixturePart(workspace: { root: string }) {
  const row = getDb()
    .select({
      kind: build.targetKind,
      id: build.targetId,
      courseId: build.courseId,
    })
    .from(build)
    .where(eq(build.id, basename(workspace.root)))
    .get()
  if (!row || (row.kind !== "lesson" && row.kind !== "checkpoint") || !row.id)
    return {}
  const listed = join(
    catalogRoots().built,
    "courses",
    row.courseId!,
    "built.json"
  )
  const built = existsSync(listed)
    ? (
        JSON.parse(readFileSync(listed, "utf8")) as { built: { id: string }[] }
      ).built.map((t) => t.id)
    : []
  return { part: { kind: row.kind, id: row.id, built } }
}

/** The service's daily backup (v1.6 FR-008); a backup that ends pokes the runner. */
export function startDailyBackup(): void {
  if (process.env.PLATO_SERVICE !== "1") return
  getDailyBackup(dbPath(), () => getRunner().poke()).start(checkMs())
}

/** Recovers interrupted builds and publications, then works the queue. */
export function startRunner(): void {
  getRunner().start()
}

/** What deleting a course or request uses in the app (v1.4 FR-009). */
export function deleteDeps(): DeleteDeps {
  return {
    db: getDb(),
    runner: getRunner(),
    roots: catalogRoots(),
    sources: sourcesDirOf(dbPath()),
    now,
  }
}

/** What the learner's build actions use in the app (`./requests`). */
export function actionDeps(): ActionDeps {
  const roots = catalogRoots()
  return {
    db: getDb(),
    connection: getChatGPT(),
    runner: getRunner(),
    course: (id) => getCourse(id),
    catalog: () => ({
      published: catalogPublished(roots),
    }),
    now,
  }
}

/** What *Edit request…* uses in the app (`./edit`): the actions' deps. */
export function editDeps(): EditDeps {
  return { ...actionDeps(), runner: getRunner() }
}
