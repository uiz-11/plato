import type { Metadata } from "next"

import { PreferencesForm } from "@/components/plato/tutor/preferences"

export const metadata: Metadata = { title: "Settings · Preferences" }

export default function PreferencesPage() {
  return <PreferencesForm />
}
