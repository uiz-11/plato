import { getDb } from "@/lib/db/client"
import { bodyOf, closed, reply } from "@/lib/teacher/gate"
import { goneOf } from "@/lib/teacher/lessons"

// Which of these chats are gone (v3 D76): a page that is shown again asks it of
// the ones it keeps unsent text for.
export async function POST(request: Request) {
  const no = await closed()
  if (no) return no
  const { ids } = await bodyOf(request)
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
    return reply({ error: "Send { ids }" }, 400)
  return reply({ gone: goneOf(getDb(), ids) })
}
