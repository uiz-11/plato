import "server-only"

import { getChatGPT } from "@/lib/chatgpt/app"
import { now } from "@/lib/clock"
import { dbPath, getDb } from "@/lib/db/client"
import { backupRunning } from "@/lib/db/daily-backup"
import { testHooksEnabled } from "@/lib/test-hooks"

import type { CallDeps } from "./call"
import { platoFolderOf } from "./staged-folder"
import { LOOKUPS } from "./tools"
import { tick } from "../teacher/worker"

/** The app's calls: its database, its ChatGPT connection, its clock. */
export function tutorDeps(): CallDeps {
  return {
    db: getDb(),
    connection: getChatGPT(),
    now,
    lookups: LOOKUPS,
    // A test of something else keeps preparing out of its way.
    prepare: !(testHooksEnabled() && process.env.PLATO_NO_PREPARE === "1"),
  }
}

/** In the always-on service, a staged upgrade ends the process (v1.6 D12, v2 D133). */
export function serviceStaged() {
  if (process.env.PLATO_SERVICE !== "1") return undefined
  return {
    folder: platoFolderOf(dbPath()),
    backupRunning,
    exit: (code: number) => process.exit(code),
  }
}

const g = globalThis as { __platoTutorWorker?: ReturnType<typeof setInterval> }

/** The worker's once-a-minute look, begun at start-up (v2 plan: After the lesson). */
export function startTutorWorker(): void {
  // A test looks more often, to see a staged upgrade applied (v2 D133).
  const every =
    (testHooksEnabled() && Number(process.env.PLATO_WORKER_TICK_MS)) || 60_000
  try {
    tick(tutorDeps(), serviceStaged())
  } catch (error) {
    // A look that fails must not stop the service from starting.
    console.error("Tutor worker:", error)
  }
  g.__platoTutorWorker ??= setInterval(() => {
    try {
      tick(tutorDeps(), serviceStaged())
    } catch (error) {
      console.error("Tutor worker:", error)
    }
  }, every)
  g.__platoTutorWorker.unref()
}
