import { redirect } from "next/navigation"

import { requireLearner } from "@/lib/auth/learner"

// v1.6's Settings page is gone: Preferences is the first tab (v2 D130). What
// ChatGPT's return brings is not lost: a return with nothing remembered lands
// here with its `chatgpt` query, which goes on to Connections, where the
// message is shown (D51).
export default async function SettingsPage(props: PageProps<"/settings">) {
  await requireLearner()
  const query = await props.searchParams
  const kept = new URLSearchParams()
  for (const [k, v] of Object.entries(query))
    for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v])
      kept.append(k, one)
  const tail = kept.size ? `?${kept}` : ""
  redirect(
    query.chatgpt === undefined
      ? `/settings/preferences${tail}`
      : `/settings/connections${tail}`
  )
}
