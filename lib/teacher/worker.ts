// The worker that finds its work in the tables (plan: After the lesson). T001
// gives it its first job: a call left `running` by a dead process is failed
// (D13), and a lesson is ended, or taken away if nothing was said, by the table
// of how a lesson ends (T005). The note and the preparing are T006 and T007.

import { kickAfter } from "../tutor/after"
import { decideAll } from "../tutor/ending"
import { runningChatTurns } from "./actions"
import { failOrphans } from "./lessons"
import { runningCalls, type CallDeps } from "../tutor/call"
import { applyStaged, type StagedDeps } from "./staged"

/** Every call and turn this process has, a chat's waiting ones too (D47). */
const alive = () => new Set([...runningCalls(), ...runningChatTurns()])

/** One look. Returns how many calls it marked failed. */
export function tick(
  deps: CallDeps,
  staged?: Omit<StagedDeps, "db" | "now" | "running">
): { repaired: number } {
  try {
    const repaired = failOrphans(deps.db, alive(), deps.now())
    decideAll(deps)
    kickAfter(deps)
    return { repaired }
  } finally {
    // At every look, whether or not a lesson exists, and whatever the rest of
    // the look did (v2 D133).
    if (staged)
      applyStaged({
        ...staged,
        db: deps.db,
        now: deps.now,
        running: () => alive().size,
      })
  }
}
