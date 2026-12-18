import { isLearner } from "@/lib/auth/learner"
import {
  here,
  leave,
  retry,
  say,
  sayNew,
  start,
  stop,
} from "@/lib/tutor/actions"
import { tutorDeps } from "@/lib/tutor/app"

// The lesson page's actions (v2 plan: A turn): say, stop, retry, start, here
// and leave. Each answers with the lesson's state. `proxy.ts` leaves /api/* to
// the handlers, so each checks the learner's passcode itself.

const NO_STORE = { "Cache-Control": "no-store" }

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; action: string }> }
) {
  const { id, action } = await params
  if (!["say", "stop", "retry", "start", "here", "leave"].includes(action))
    return Response.json(
      { error: "No such action" },
      { status: 404, headers: NO_STORE }
    )
  if (!(await isLearner()))
    return Response.json(
      { error: "Unlock Plato first" },
      { status: 401, headers: NO_STORE }
    )
  const raw: unknown = await request.json().catch(() => null)
  const body = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >
  const deps = tutorDeps()
  const result =
    action === "say" && id === "new"
      ? sayNew(deps, body)
      : action === "say"
        ? say(deps, id, body)
        : action === "stop"
          ? stop(deps, id, body.callId)
          : action === "retry"
            ? retry(deps, id, body.callId)
            : action === "start"
              ? start(deps, id)
              : action === "here"
                ? here(deps, id)
                : leave(deps, id)
  return Response.json(result.body, {
    status: result.status,
    headers: NO_STORE,
  })
}
