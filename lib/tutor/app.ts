import "server-only"

import { getChatGPT } from "@/lib/chatgpt/app"
import { now } from "@/lib/clock"
import { getDb } from "@/lib/db/client"
import { testHooksEnabled } from "@/lib/test-hooks"

import type { CallDeps } from "./call"
import { tick } from "./worker"

/** The app's calls: its database, its ChatGPT connection, its clock. */
export function tutorDeps(): CallDeps {
  return {
    db: getDb(),
    connection: getChatGPT(),
    now,
    // A test of something else keeps preparing out of its way.
    prepare: !(testHooksEnabled() && process.env.PLATO_NO_PREPARE === "1"),
  }
}

const g = globalThis as { __platoTutorWorker?: ReturnType<typeof setInterval> }

/** The worker's once-a-minute look, begun at start-up (v2 plan: After the lesson). */
export function startTutorWorker(): void {
  tick(tutorDeps())
  g.__platoTutorWorker ??= setInterval(() => {
    try {
      tick(tutorDeps())
    } catch (error) {
      console.error("Tutor worker:", error)
    }
  }, 60_000)
  g.__platoTutorWorker.unref()
}
