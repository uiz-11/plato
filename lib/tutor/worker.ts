// The worker that finds its work in the tables (plan: After the lesson). T001
// gives it its first job: a call left `running` by a dead process is failed
// (D13), and a lesson is ended, or taken away if nothing was said, by the table
// of how a lesson ends (T005). The note and the preparing are T006 and T007.

import { kickAfter } from "./after"
import { decideAll } from "./ending"
import { failOrphans } from "./lessons"
import { runningCalls, type CallDeps } from "./call"

/** One look. Returns how many calls it marked failed. */
export function tick(deps: CallDeps): { repaired: number } {
  const repaired = failOrphans(deps.db, runningCalls(), deps.now())
  decideAll(deps)
  kickAfter(deps)
  return { repaired }
}
