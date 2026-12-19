import { isLearner } from "@/lib/auth/learner"
import { testHooksEnabled } from "@/lib/test-hooks"
import { subjectsEventStream } from "@/lib/tutor/subjects-stream"

// Today's and the subject's page's stream (v2 decision D86). `proxy.ts` leaves
// /api/* to the handlers, so this one checks the learner's passcode itself.

const NO_STORE = { "Cache-Control": "no-store" }

/** The minute, shortened by a test with `PLATO_SUBJECTS_TICK_MS`. */
function tickMs(): number | undefined {
  if (!testHooksEnabled()) return undefined
  const n = Number(process.env.PLATO_SUBJECTS_TICK_MS)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

export async function GET(request: Request) {
  if (!(await isLearner()))
    return Response.json(
      { error: "Unlock Plato first" },
      { status: 401, headers: NO_STORE }
    )
  return new Response(
    subjectsEventStream({ signal: request.signal, tickMs: tickMs() }),
    {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    }
  )
}
