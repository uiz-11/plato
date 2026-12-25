import "server-only"

import { isLearner } from "@/lib/auth/learner"
import { testHooksEnabled } from "@/lib/test-hooks"

export const NO_STORE = { "Cache-Control": "no-store" }

export const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: NO_STORE })

/**
 * What every address of the chat asks first (D45): until the switch-over it
 * is not there without the test hooks. `proxy.ts` leaves /api/* to the
 * handlers, so the passcode is checked here too.
 */
export async function closed(): Promise<Response | null> {
  if (!testHooksEnabled()) return reply({ error: "Not found" }, 404)
  if (!(await isLearner())) return reply({ error: "Unlock Plato first" }, 401)
  return null
}

export async function bodyOf(
  request: Request
): Promise<Record<string, unknown>> {
  const raw: unknown = await request.json().catch(() => null)
  return (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >
}
