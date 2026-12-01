import { claimRequest, releaseRequest } from "@/lib/dal/pipeline"

import { refused, respond } from "../../gate"

// One request for the operator CLI (spec FR-021, FR-022): `course:build`
// claims it before building and releases it on `release`. Behind the same
// bearer gate as the export.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MESSAGES = {
  not_found: [404, "No such request"],
  app_build: [409, "The app is building this request"],
  closed: [409, "This request is already published or marked Not built"],
} as const

/** Reserves the request for the operator and returns it. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/pipeline/requests/[id]">
) {
  const denied = refused(request)
  if (denied) return denied
  const id = (await ctx.params).id.toLowerCase()
  if (!UUID.test(id)) return failure("not_found")
  const result = await claimRequest(id)
  return result.ok ? respond(result.request) : failure(result.reason)
}

/** Returns the request to the app. */
export async function DELETE(
  request: Request,
  ctx: RouteContext<"/api/pipeline/requests/[id]">
) {
  const denied = refused(request)
  if (denied) return denied
  const id = (await ctx.params).id.toLowerCase()
  if (!UUID.test(id)) return failure("not_found")
  const result = await releaseRequest(id)
  return result.ok ? respond({ released: id }) : failure(result.reason)
}

function failure(reason: keyof typeof MESSAGES): Response {
  const [status, error] = MESSAGES[reason]
  return respond({ error, reason }, status)
}
