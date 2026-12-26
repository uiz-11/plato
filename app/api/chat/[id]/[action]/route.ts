import { here, retry, say, stop } from "@/lib/teacher/actions"
import { chatDeps } from "@/lib/teacher/app"
import { bodyOf, closed, reply, saidOf } from "@/lib/teacher/gate"

// The chat page's actions: say, stop, retry and here (v3 D45, D46). Each
// answers with the chat's state.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; action: string }> }
) {
  const no = await closed()
  if (no) return no
  const { id, action } = await params
  if (!["say", "stop", "retry", "here"].includes(action))
    return reply({ error: "No such action" }, 404)
  const deps = chatDeps()
  if (action === "say") {
    const said = await saidOf(request)
    if (!said) return reply({ error: "The message is too long" }, 413)
    const result = say(deps, id, said)
    return reply(result.body, result.status)
  }
  const body = await bodyOf(request)
  const result =
    action === "stop"
      ? stop(deps, id, body.callId)
      : action === "retry"
        ? retry(deps, id, body.callId)
        : here(deps, id)
  return reply(result.body, result.status)
}
