import { notFound } from "next/navigation"

import { deleteHooks, setDeleteHooks } from "@/lib/tutor/delete-hooks"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (§10.1; v2.3 D13): `{ failOnce: true }` makes the next
// delete's transaction throw once; `{ reset: true }` clears it. Not found
// unless `PLATO_TEST_HOOKS=1`.

export function GET() {
  if (!testHooksEnabled()) notFound()
  return Response.json(deleteHooks())
}

const bad = (message: string) =>
  Response.json({ error: message }, { status: 400 })

export async function POST(request: Request) {
  if (!testHooksEnabled()) notFound()
  const body: unknown = await request.json().catch(() => null)
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return bad("Expected a JSON object")
  const change: Record<string, unknown> = { ...body }
  for (const k of Object.keys(change))
    if (!["failOnce", "reset"].includes(k)) return bad(`Unknown key ${k}`)
    else if (typeof change[k] !== "boolean")
      return bad(`${k} must be true or false`)
  setDeleteHooks(change as Parameters<typeof setDeleteHooks>[0])
  return Response.json(deleteHooks())
}
