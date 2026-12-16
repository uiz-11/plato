import { z } from "zod"

import { isLearner } from "@/lib/auth/learner"
import { bootAt } from "@/lib/builds/app"
import { acknowledgeNotices } from "@/lib/builds/notices"
import { buildEventStream } from "@/lib/builds/stream"
import { now } from "@/lib/clock"
import { readBuildBlock } from "@/lib/dal/chatgpt"
import { getDb } from "@/lib/db/client"

// The shell's build event stream (spec FR-014, FR-016; plan: Live progress
// and notices). `proxy.ts` leaves /api/* to the handlers, so both methods
// check the learner's passcode cookie (or bearer passcode) themselves.
//
// GET   Server-Sent Events: `builds`, `build` (with `?build=<id>`) and
//       `notice`. `?notices=0` leaves notices for another tab.
// POST  `{ "ack": [<notice id>, …] }`: those notices were shown.

function refused(): Response {
  return Response.json(
    { error: "Unlock Plato first" },
    { status: 401, headers: { "Cache-Control": "no-store" } }
  )
}

export async function GET(request: Request) {
  if (!(await isLearner())) return refused()
  const url = new URL(request.url)
  const stream = buildEventStream({
    db: getDb(),
    now,
    bootAt,
    buildId: url.searchParams.get("build"),
    notices: url.searchParams.get("notices") !== "0",
    blocked: () => readBuildBlock() !== null,
    signal: request.signal,
  })
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      // A reverse proxy must pass each event on at once.
      "X-Accel-Buffering": "no",
    },
  })
}

const Ack = z.strictObject({
  ack: z.array(z.number().int().positive()).max(100),
})

export async function POST(request: Request) {
  if (!(await isLearner())) return refused()
  const body = Ack.safeParse(await request.json().catch(() => null))
  if (!body.success)
    return Response.json(
      { error: 'Send { "ack": [<notice id>, …] }' },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    )
  acknowledgeNotices(getDb(), body.data.ack, now())
  return new Response(null, { status: 204 })
}
