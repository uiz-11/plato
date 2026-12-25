// The worker's look as it was until v3 (v2 plan: After the lesson), for the
// tests of the old code, which stay until it goes (v3 T009 D121, T010).

import { runningChatTurns } from "@/lib/teacher/actions"
import { failOrphans } from "@/lib/teacher/lessons"
import { kickAfter } from "@/lib/tutor/after"
import { runningCalls, type CallDeps } from "@/lib/tutor/call"
import { decideAll } from "@/lib/tutor/ending"

export function tick(deps: CallDeps): { repaired: number } {
  const alive = new Set([...runningCalls(), ...runningChatTurns()])
  const repaired = failOrphans(deps.db, alive, deps.now())
  decideAll(deps)
  kickAfter(deps)
  return { repaired }
}
