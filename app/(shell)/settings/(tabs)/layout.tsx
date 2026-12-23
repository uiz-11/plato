import { PreferencesProvider } from "@/components/plato/tutor/preferences"
import { SettingsTabs } from "@/components/plato/tutor/settings-tabs"
import { getLanguage } from "@/lib/words/saved"
import { getPreferences } from "@/lib/dal/tutor-memory"
import { words } from "@/lib/words"
import { keepEnd } from "@/lib/words/fit"

// Settings with its two tabs (v2 T009; wireframes F). The texts are read here,
// once, and a provider keeps them across tabs (D55). Nothing links to these
// addresses until T011 (D50).
export default async function SettingsTabsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const texts = await getPreferences()
  const W = words(getLanguage())
  return (
    <PreferencesProvider initial={texts}>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-6">
        <h1 className="text-2xl font-semibold md:text-3xl">
          {keepEnd(W["preferences.settings"])}
        </h1>
        <SettingsTabs />
        {children}
      </div>
    </PreferencesProvider>
  )
}
