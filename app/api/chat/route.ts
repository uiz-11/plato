import { newChat } from "@/lib/teacher/actions"
import { chatDeps } from "@/lib/teacher/app"
import { bodyOf, closed, reply } from "@/lib/teacher/gate"

// A new subject, which is an empty chat (v3 D41).
export async function POST(request: Request) {
  const no = await closed()
  if (no) return no
  const result = newChat(chatDeps(), await bodyOf(request))
  return reply(result.body, result.status)
}
