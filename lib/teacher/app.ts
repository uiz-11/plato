import "server-only"

import { homedir } from "node:os"
import { dirname } from "node:path"

import { now, timeZone } from "@/lib/clock"
import { testHooksEnabled } from "@/lib/test-hooks"
import { dbPath, getDb } from "@/lib/db/client"
import { backupRunning } from "@/lib/db/daily-backup"

import { platoFolderOf } from "../tutor/staged-folder"
import type { ChatDeps } from "./actions"
import { PROGRAM } from "./claude"
import { tick, type WorkerDeps } from "./worker"

/** The app's chats: its database, its clock and the teacher on this computer. */
export function chatDeps(): ChatDeps {
  return {
    db: getDb(),
    now,
    zone: timeZone(),
    teacher: {
      program: process.env.PLATO_CLAUDE || PROGRAM,
      teacher: process.env.PLATO_TEACHER,
      // A test does not wait 3 minutes to see an answer run out of time.
      timeoutMs:
        (testHooksEnabled() && Number(process.env.PLATO_ANSWER_MS)) ||
        undefined,
      home: homedir(),
      dataDir: dirname(dbPath()),
    },
    // The server itself: `PORT` as the service and `next dev` set it.
    address: `http://127.0.0.1:${process.env.PORT || 3000}/api/teacher-tools`,
  }
}

export const workerDeps = (): WorkerDeps => ({ db: getDb(), now })

/** In the always-on service, a staged upgrade ends the process (v1.6 D12, v2 D133). */
export function serviceStaged() {
  if (process.env.PLATO_SERVICE !== "1") return undefined
  return {
    folder: platoFolderOf(dbPath()),
    backupRunning,
    exit: (code: number) => process.exit(code),
  }
}

const g = globalThis as { __platoWorker?: ReturnType<typeof setInterval> }

/** The worker's once-a-minute look, begun at start-up (v2 D11, v3 D121). */
export function startWorker(): void {
  // A test looks more often, to see a staged upgrade applied (v2 D133).
  const every =
    (testHooksEnabled() && Number(process.env.PLATO_WORKER_TICK_MS)) || 60_000
  try {
    tick(workerDeps(), serviceStaged())
  } catch (error) {
    // A look that fails must not stop the service from starting.
    console.error("Worker:", error)
  }
  g.__platoWorker ??= setInterval(() => {
    try {
      tick(workerDeps(), serviceStaged())
    } catch (error) {
      console.error("Worker:", error)
    }
  }, every)
  g.__platoWorker.unref()
}
