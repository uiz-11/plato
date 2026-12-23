// The test hooks of deleting a subject (v2.3 D13, D14). The state is on
// `globalThis` because the test route that sets it and the subject route that
// reads it are different bundles of one server. Both answer as if it were not
// there unless `PLATO_TEST_HOOKS=1`.

import { testHooksEnabled } from "@/lib/test-hooks"

const g = globalThis as { __platoDeleteHooks?: { failOnce: boolean } }
const state = () => (g.__platoDeleteHooks ??= { failOnce: false })

export function setDeleteHooks(change: {
  failOnce?: boolean
  reset?: boolean
}): void {
  if (change.reset) state().failOnce = false
  if (change.failOnce !== undefined) state().failOnce = change.failOnce
}

export function deleteHooks(): { failOnce: boolean } {
  return { ...state() }
}

/** Inside the transaction: throws once when a test asked for it (D13). */
export function failIfAsked(): void {
  if (!testHooksEnabled()) return
  const s = state()
  if (!s.failOnce) return
  s.failOnce = false
  throw new Error("Test hook: the delete fails once")
}

export const DELETE_STOP_POINTS = ["after-commit", "after-vacuum"] as const
export type DeleteStopPoint = (typeof DELETE_STOP_POINTS)[number]

/**
 * Kills the process at `point` when `PLATO_DELETE_STOP` names it, as the
 * upgrade's `killAt` does: `SIGKILL`, so no `finally` runs (D14).
 */
export function stopAt(point: DeleteStopPoint): void {
  if (!testHooksEnabled()) return
  const wanted = process.env.PLATO_DELETE_STOP
  if (!wanted) return
  if (!(DELETE_STOP_POINTS as readonly string[]).includes(wanted))
    throw new Error(`PLATO_DELETE_STOP: no such point "${wanted}"`)
  if (wanted === point) process.kill(process.pid, "SIGKILL")
}
