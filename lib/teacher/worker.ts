// The worker's look (v3 plan: Upgrade and switching over; decision D121). It has
// two jobs: a turn left `running` by a dead process is failed (v2 D13), and a
// staged upgrade is handed over. It asks no teacher and reads nothing else, so
// rows of a lesson that waits for its note or its preparing stay as they are.

import type { Db } from "@/lib/db/client"

import { runningChatTurns } from "./actions"
import { failOrphans } from "./lessons"
import { applyStaged, type StagedDeps } from "./staged"

export interface WorkerDeps {
  db: Db
  now: () => number
}

/** One look. Returns how many turns it marked failed. */
export function tick(
  deps: WorkerDeps,
  staged?: Omit<StagedDeps, "db" | "now" | "running">
): { repaired: number } {
  try {
    return { repaired: failOrphans(deps.db, runningChatTurns(), deps.now()) }
  } finally {
    // At every look, whatever the repair did (v2 D133).
    if (staged)
      applyStaged({
        ...staged,
        ...deps,
        running: () => runningChatTurns().size,
      })
  }
}
