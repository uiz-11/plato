import type { Metadata } from "next"

import { PreferencesForm } from "@/components/plato/tutor/preferences"
import { requireLearner } from "@/lib/auth/learner"
import { testHooksEnabled } from "@/lib/test-hooks"

export const metadata: Metadata = { title: "Settings · Preferences" }

export default async function PreferencesPage() {
  await requireLearner()
  // The Language select waits for T003 (v2.1 D11).
  return <PreferencesForm languageSelect={testHooksEnabled()} />
}
