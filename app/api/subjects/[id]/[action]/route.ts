import { isLearner } from "@/lib/auth/learner"
import { getDb } from "@/lib/db/client"
import { deleteSubject } from "@/lib/teacher/delete-subject"

// Deleting a subject (v2.3 D12), which answers before its clean-up of the
// files. `proxy.ts` leaves /api/* to the handlers, so it checks the passcode
// itself.

const NO_STORE = { "Cache-Control": "no-store" }

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; action: string }> }
) {
  const { id, action } = await params
  if (action !== "delete")
    return Response.json(
      { error: "No such action" },
      { status: 404, headers: NO_STORE }
    )
  if (!(await isLearner()))
    return Response.json(
      { error: "Unlock Plato first" },
      { status: 401, headers: NO_STORE }
    )
  const result = deleteSubject({ db: getDb() }, id)
  return Response.json(result.body, {
    status: result.status,
    headers: NO_STORE,
  })
}
