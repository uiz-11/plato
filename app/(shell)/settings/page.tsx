import type { Metadata } from "next"

import { LanguageSelect } from "@/components/plato/language-select"
import { requireLearner } from "@/lib/auth/learner"
import { words } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"
import { getLanguage } from "@/lib/words/saved"

// Settings: the language only (v3 wireframes G).

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { absolute: words(getLanguage())["tabTitle.settingsPlato"] },
  }
}

export default async function SettingsPage() {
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
