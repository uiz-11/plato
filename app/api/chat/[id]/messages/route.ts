import { getDb } from "@/lib/db/client"
import { chatOf } from "@/lib/teacher/actions"
import { partBefore } from "@/lib/teacher/chat"
import { closed, reply } from "@/lib/teacher/gate"

// The chat read back in parts of 50 (v3 D42): the newest, or those before one.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const no = await closed()
  if (no) return no
  const { id } = await params
  const raw = new URL(request.url).searchParams.get("before")
  if (raw !== null && !/^\d{1,15}$/.test(raw))
    return reply({ error: "before is a whole number" }, 400)
  const db = getDb()
  if (!chatOf(db, id)) return reply({ error: "No such chat" }, 404)
  return reply({
    messages: partBefore(db, id, raw === null ? undefined : Number(raw)),
  })
}
