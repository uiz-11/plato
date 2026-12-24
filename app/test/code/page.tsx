import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { connection } from "next/server"

import { testHooksEnabled } from "@/lib/test-hooks"

import { Samples } from "./samples"

export const metadata: Metadata = { title: "Code" }

/**
 * v3 T005: the chat's blocks of code, drawn for e2e/v3-code.spec.ts, test
 * hooks only. The chat itself comes with T004.
 */
export default async function Page() {
  // The variable is read when asked, not when built (D32 of v2).
  await connection()
  if (!testHooksEnabled()) notFound()
  return (
    <main className="mx-auto max-w-2xl p-4">
      <h1>Code</h1>
      <Samples />
    </main>
  )
}
