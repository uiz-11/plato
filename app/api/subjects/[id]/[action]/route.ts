import { isLearner } from "@/lib/auth/learner"
import { tutorDeps } from "@/lib/tutor/app"
import { deleteSubject } from "@/lib/teacher/delete-subject"
import { opened, startFromBlock, tryAgain } from "@/lib/tutor/subject-actions"

// What Today's blocks and the subject's bar can do (v2 decisions D84, D85):
// start, retry (Try again) and open (the subject's page was opened); and
// delete (v2.3 D12), which answers before its clean-up of the files.
// `proxy.ts` leaves /api/* to the handlers, so each checks the passcode itself.

const NO_STORE = { "Cache-Control": "no-store" }

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; action: string }> }
) {
  const { id, action } = await params
  if (!["start", "retry", "open", "delete"].includes(action))
    return Response.json(
      { error: "No such action" },
      { status: 404, headers: NO_STORE }
    )
  if (!(await isLearner()))
    return Response.json(
      { error: "Unlock Plato first" },
      { status: 401, headers: NO_STORE }
    )
  const deps = tutorDeps()
  const result =
    action === "delete"
      ? deleteSubject(deps, id)
      : action === "start"
        ? startFromBlock(deps, id)
        : action === "retry"
          ? tryAgain(deps, id)
          : opened(deps, id)
  return Response.json(result.body, {
    status: result.status,
    headers: NO_STORE,
  })
}
