import type { Metadata } from "next"

import { RequestForm } from "@/components/plato/request-form"
import { getConnection } from "@/lib/dal/chatgpt"

export const metadata: Metadata = { title: "New request" }

// New request (§9.4, spec F1, FR-007, v1.1 WF-B1).
export default async function NewRequestPage() {
  const connection = await getConnection()
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold md:text-3xl">New request</h1>
      <RequestForm connection={connection.state} />
    </div>
  )
}
