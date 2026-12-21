import type { Metadata } from "next"

import { ConnectionSettings } from "@/components/plato/chatgpt/connection-settings"
import { settingsWords } from "@/components/plato/tutor/words"
import { CALLBACK_RESULTS } from "@/lib/chatgpt/callback"
import { getConnection } from "@/lib/dal/chatgpt"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { absolute: words(getLanguage())["tabTitle.settingsPlato"] },
  }
}

// Connections: today's ChatGPT card with v2's words and no plan line (v2 D52).
export default async function ConnectionsPage({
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
    <ConnectionSettings
      connection={connection}
      returned={returned}
      words={settingsWords}
    />
  )
}
