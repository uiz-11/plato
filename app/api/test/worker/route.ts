import { notFound } from "next/navigation"

import { serviceStaged, workerDeps } from "@/lib/teacher/app"
import { tick } from "@/lib/teacher/worker"
import { testHooksEnabled } from "@/lib/test-hooks"

// Test hooks only (v2 D11): the worker's once-a-minute look, now.
export function POST() {
  if (!testHooksEnabled()) notFound()
  return Response.json(tick(workerDeps(), serviceStaged()))
}
