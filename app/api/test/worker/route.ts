import { notFound } from "next/navigation"

import { serviceStaged, tutorDeps } from "@/lib/tutor/app"
import { tick } from "@/lib/tutor/worker"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (v2 D11): the worker's once-a-minute look, now.
export function POST() {
  if (!testHooksEnabled()) notFound()
  return Response.json(tick(tutorDeps(), serviceStaged()))
}
