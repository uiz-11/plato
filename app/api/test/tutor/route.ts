import { notFound } from "next/navigation"

import { now } from "@/lib/clock"
import { getDb } from "@/lib/db/client"
import { testHooksEnabled } from "@/lib/test-hooks"
import { dump, resetV2, seedV2, type Seed } from "@/lib/tutor/seed"

// Test hooks only (v2 D11): seed rows of the v2 tables, empty them, and read
// them back. The scripted tutor itself is the fake provider's (D12).

export function GET() {
  if (!testHooksEnabled()) notFound()
  return Response.json(dump(getDb()))
}

export async function POST(request: Request) {
  if (!testHooksEnabled()) notFound()
  const body = (await request.json().catch(() => null)) as {
    reset?: boolean
    seed?: Seed
  } | null
  if (!body || typeof body !== "object")
    return Response.json({ error: "Expected a JSON object" }, { status: 400 })
  const db = getDb()
  if (body.reset) resetV2(db)
  if (body.seed) seedV2(db, body.seed, now())
  return Response.json(dump(db))
}
