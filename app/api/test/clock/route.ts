import { notFound } from "next/navigation"

import {
  clockFrozenAt,
  clockOffsetDays,
  freezeClock,
  now,
  setClockOffsetDays,
  setClockOffsetMs,
} from "@/lib/clock"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (§10.1): moves `now()` so an e2e test can reach the next day.
// `{ days }` sets the offset from the real clock; it does not add to it.

// Ten years either way covers any journey and keeps `now()` a safe integer.
const MAX_DAYS = 3650

function state() {
  return Response.json({
    days: clockOffsetDays(),
    now: now(),
    frozenAt: clockFrozenAt(),
  })
}

export function GET() {
  if (!testHooksEnabled()) notFound()
  return state()
}

const MAX_MS = MAX_DAYS * 24 * 60 * 60 * 1000

const bad = (message: string) =>
  Response.json({ error: message }, { status: 400 })

export async function POST(request: Request) {
  if (!testHooksEnabled()) notFound()
  const body: unknown = await request.json().catch(() => null)
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return bad("Expected a JSON object")
  const has = (k: string) => k in body
  // v2 D11: exactly one of `ms` (an integer offset) and `freeze` (an integer
  // epoch time, or null to run again); `days` is as it was.
  if (has("ms") || has("freeze")) {
    if (has("ms") && has("freeze")) return bad("Give ms or freeze, not both")
    if (has("days")) return bad("Give days or ms or freeze, not more")
    if ("ms" in body) {
      const ms = body.ms
      if (!Number.isSafeInteger(ms) || Math.abs(ms as number) > MAX_MS)
        return bad(`Expected { ms: integer } with |ms| <= ${MAX_MS}`)
      setClockOffsetMs(ms as number)
    } else {
      const at = (body as { freeze: unknown }).freeze
      if (at !== null && !Number.isSafeInteger(at))
        return bad("Expected { freeze: integer epoch ms | null }")
      freezeClock(at as number | null)
    }
    return state()
  }
  const days = "days" in body ? body.days : undefined
  if (
    typeof days !== "number" ||
    !Number.isFinite(days) ||
    Math.abs(days) > MAX_DAYS
  )
    return bad(`Expected { days: number } with |days| <= ${MAX_DAYS}`)
  setClockOffsetDays(days)
  return state()
}
