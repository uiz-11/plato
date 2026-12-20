import { notFound } from "next/navigation"

import { languageHooks, setLanguageHooks } from "@/lib/language-hooks"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (§10.1; v2.1 D13): `{ fail }` makes every language save
// fail, `{ hold }` makes a save wait for `{ release: true }`, `{ reset: true }`
// puts both back and clears the list of what was received. Not found unless
// `PLATO_TEST_HOOKS=1`.

export function GET() {
  if (!testHooksEnabled()) notFound()
  return Response.json(languageHooks())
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
    if (!["fail", "hold", "release", "reset"].includes(k))
      return bad(`Unknown key ${k}`)
    else if (typeof change[k] !== "boolean")
      return bad(`${k} must be true or false`)
  setLanguageHooks(change as Parameters<typeof setLanguageHooks>[0])
  return Response.json(languageHooks())
}
