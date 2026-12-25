import { getDb } from "@/lib/db/client"
import { chatState } from "@/lib/teacher/actions"
import { entriesSince } from "@/lib/teacher/chat"
import { closed, reply } from "@/lib/teacher/gate"
import { lessonEventStream, startAfter } from "@/lib/teacher/stream"

// The chat's event stream (v3 D42, D50), a lesson's stream with its own reads.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const no = await closed()
  if (no) return no
  const { id } = await params
  const url = new URL(request.url)
  const after = startAfter(
    request.headers.get("last-event-id"),
    url.searchParams.get("after")
  )
  if (after === null)
    return reply({ error: "after and Last-Event-ID are whole numbers" }, 400)
  const db = getDb()
  return new Response(
    lessonEventStream({
      db,
      lessonId: id,
      after,
      signal: request.signal,
      entries: (from) => entriesSince(db, id, from),
      state: () => chatState(db, id),
    }),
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
