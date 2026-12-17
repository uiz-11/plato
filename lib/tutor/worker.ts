// The worker that finds its work in the tables (plan: After the lesson). T001
// gives it its first job: a call left `running` by a dead process is failed
// (D13). The note and the preparing are T006 and T007.

import { failOrphans } from "./lessons"
import { runningCalls, type CallDeps } from "./call"

/** One look. Returns how many calls it marked failed. */
export function tick(deps: CallDeps): { repaired: number } {
  return { repaired: failOrphans(deps.db, runningCalls(), deps.now()) }
}
