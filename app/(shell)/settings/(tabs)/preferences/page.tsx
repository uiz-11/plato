import type { Metadata } from "next"

import { PreferencesForm } from "@/components/plato/tutor/preferences"
import { requireLearner } from "@/lib/auth/learner"

export const metadata: Metadata = { title: "Settings · Preferences" }

export default async function PreferencesPage() {
  await requireLearner()
  return <PreferencesForm />
}
