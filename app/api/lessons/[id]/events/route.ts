import { isLearner } from "@/lib/auth/learner"
import { getDb } from "@/lib/db/client"
import { getLesson } from "@/lib/tutor/lessons"
import { lessonEventStream, startAfter } from "@/lib/tutor/stream"

// The lesson's event stream (v2 decisions D1–D3). `proxy.ts` leaves /api/* to
// the handlers, so this one checks the learner's passcode itself.

const NO_STORE = { "Cache-Control": "no-store" }

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!(await isLearner()))
    return Response.json(
      { error: "Unlock Plato first" },
      { status: 401, headers: NO_STORE }
    )
  const { id } = await params
  const url = new URL(request.url)
  const after = startAfter(
    request.headers.get("last-event-id"),
    url.searchParams.get("after")
  )
  if (after === null)
    return Response.json(
      { error: "after and Last-Event-ID are whole numbers" },
      { status: 400, headers: NO_STORE }
    )
  const db = getDb()
  if (!getLesson(db, id))
    return Response.json(
      { error: "No such lesson" },
      { status: 404, headers: NO_STORE }
    )
  return new Response(
    lessonEventStream({ db, lessonId: id, after, signal: request.signal }),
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
