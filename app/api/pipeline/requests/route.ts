import { listOpenRequests, reserveOpenRequests } from "@/lib/dal/pipeline"

import { refused, respond } from "../gate"

// The pipeline export (§11.1): open course requests for `requests:export`,
// which POSTs to reserve them; a GET only lists them. Behind the bearer gate
// (`../gate.ts`).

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
