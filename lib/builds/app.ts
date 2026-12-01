import "server-only"

import { dirname, join, resolve } from "node:path"

import { connectionModel } from "@/lib/builder/model"
import { getChatGPT } from "@/lib/chatgpt/app"
import { now } from "@/lib/clock"
import { catalogRoots } from "@/lib/content/load"
import { dbPath, getDb } from "@/lib/db/client"

import { BuildRunner } from "./runner"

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
    now,
  })
  return g.__platoRunner
}

/** Recovers interrupted builds and publications, then works the queue. */
export function startRunner(): void {
  getRunner().start()
}
