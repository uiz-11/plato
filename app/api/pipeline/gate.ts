import { readAuthConfig } from "@/lib/auth/config"
import { bearerToken, passcodeMatches } from "@/lib/auth/session"

// The bearer gate of the operator pipeline routes (§11.1; plan: Operator
// workflow): the passcode as a bearer token; a session cookie alone is not
// enough, since only the operator's scripts call them. With the gate off
// (development, §8.5) they are open too.

/** A 401 response unless the request carries the passcode, else null. */
export function refused(request: Request): Response | null {
  const config = readAuthConfig()
  if (!config) return null
  const token = bearerToken(request.headers.get("authorization"))
  if (token !== null && passcodeMatches(token, config.passcode)) return null
  return Response.json(
    { error: "Send Authorization: Bearer <PLATO_PASSCODE>" },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": "Bearer",
        "Cache-Control": "no-store",
      },
    }
  )
}

export function respond(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}
