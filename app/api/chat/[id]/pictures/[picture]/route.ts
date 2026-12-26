import { getDb } from "@/lib/db/client"
import { closed, NO_STORE, reply } from "@/lib/teacher/gate"
import { pictureOf } from "@/lib/teacher/pictures"

// One picture of the chat, or its small copy with ?small (v3 D87).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; picture: string }> }
) {
  const no = await closed()
  if (no) return no
  const { id, picture } = await params
  const small = new URL(request.url).searchParams.has("small")
  const found = pictureOf(getDb(), id, picture, small)
  if (!found) return reply({ error: "No such picture" }, 404)
  return new Response(new Uint8Array(found.data), {
    headers: {
      ...NO_STORE,
      "Content-Type": found.type,
      "X-Content-Type-Options": "nosniff",
    },
  })
}
