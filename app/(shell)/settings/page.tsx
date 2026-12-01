import type { Metadata } from "next"

import { ConnectionSettings } from "@/components/plato/chatgpt/connection-settings"
import { CALLBACK_RESULTS } from "@/lib/chatgpt/callback"
import { getConnection } from "@/lib/dal/chatgpt"

export const metadata: Metadata = { title: "Settings" }

// Settings (WF-A): the ChatGPT connection (spec FR-001–FR-005).
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ chatgpt?: string | string[] }>
}) {
  const [connection, { chatgpt }] = await Promise.all([
    getConnection(),
    searchParams,
  ])
  const returned = CALLBACK_RESULTS.find((r) => r === chatgpt) ?? null
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold md:text-3xl">Settings</h1>
      <ConnectionSettings connection={connection} returned={returned} />
    </div>
  )
}
