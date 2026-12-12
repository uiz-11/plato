import { notFound } from "next/navigation"

import { gateState, releaseGate, setGate } from "@/lib/builds/builder-gate"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (§10.1): holds, fails or releases the fixture builder's
// model calls (lib/builds/builder-gate.ts). `{ hold: "find sources" }` holds
// that task's calls, `{ hold: null }` stops holding, `{ fail: true }` fails
// every call, and `{ release: true }` lets the calls held now go on.

export function GET() {
  if (!testHooksEnabled()) notFound()
  return Response.json(gateState())
}

export async function POST(request: Request) {
  if (!testHooksEnabled()) notFound()
  const body: unknown = await request.json().catch(() => null)
  if (typeof body !== "object" || body === null)
    return Response.json({ error: "Expected a JSON object" }, { status: 400 })
  const { hold, fail, release } = body as Record<string, unknown>
  if (
    (hold !== undefined && hold !== null && typeof hold !== "string") ||
    (fail !== undefined && typeof fail !== "boolean") ||
    (release !== undefined && release !== true)
  )
    return Response.json(
      {
        error:
          "Expected { hold?: string | null, fail?: boolean, release?: true }",
      },
      { status: 400 }
    )
  setGate({
    ...(hold !== undefined ? { hold: hold as string | null } : {}),
    ...(fail !== undefined ? { fail: fail as boolean } : {}),
  })
  const released = release ? releaseGate() : 0
  return Response.json({ ...gateState(), released })
}
