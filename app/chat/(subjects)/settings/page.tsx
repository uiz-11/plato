import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { LanguageSelect } from "@/components/plato/language-select"
import { requireLearner } from "@/lib/auth/learner"
import { testHooksEnabled } from "@/lib/test-hooks"
import { words } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"
import { getLanguage } from "@/lib/words/saved"

// The chat's Settings: the language only (v3 T008; wireframes G; D105). T009
// moves it to `/settings`.

export async function generateMetadata(): Promise<Metadata> {
  // A normal build shows nothing of the chat (D112).
  if (!testHooksEnabled()) return {}
  return {
    title: { absolute: words(getLanguage())["tabTitle.settingsPlato"] },
  }
}

export default async function ChatSettingsPage() {
  if (!testHooksEnabled()) notFound()
  await requireLearner()
  const w = words(getLanguage())
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold md:text-3xl">
        {keepEnd(w["preferences.settings"])}
      </h1>
      <LanguageSelect />
    </div>
  )
}
