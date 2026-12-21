import type { Metadata } from "next"

import { PreferencesForm } from "@/components/plato/tutor/preferences"
import { requireLearner } from "@/lib/auth/learner"
import { testHooksEnabled } from "@/lib/test-hooks"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { absolute: words(getLanguage())["tabTitle.settingsPlato"] },
  }
}

export default async function PreferencesPage() {
  await requireLearner()
  // The Language select waits for T003 (v2.1 D11).
  return <PreferencesForm languageSelect={testHooksEnabled()} />
}
