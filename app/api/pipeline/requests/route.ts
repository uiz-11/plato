import { readAuthConfig } from "@/lib/auth/config"
import { bearerToken, passcodeMatches } from "@/lib/auth/session"
import { listOpenRequests, reserveOpenRequests } from "@/lib/dal/pipeline"

// The pipeline export (§11.1): open course requests for `requests:export`,
// which POSTs to reserve them; a GET only lists them.
// The one production Route Handler (D8). It needs the passcode as a bearer
// token; a session cookie alone is not enough, since only the operator's
// script calls it. With the gate off (development, §8.5) it is open too.

/** Lists the open requests without changing anything. */
export async function GET(request: Request) {
  return refused(request) ?? respond(await listOpenRequests())
}

/**
 * Lists the open requests and reserves them for the operator (spec FR-022).
 * A POST, so looking at the endpoint, in a browser or with the gate off,
 * never reserves anything.
 */
export async function POST(request: Request) {
  return refused(request) ?? respond(await reserveOpenRequests())
}

function refused(request: Request): Response | null {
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

function respond(requests: unknown): Response {
  return Response.json(requests, { headers: { "Cache-Control": "no-store" } })
}
