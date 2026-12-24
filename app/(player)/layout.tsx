import { ClearGoneDrafts } from "@/components/plato/clear-gone-drafts"
import { lessonIdsIfUnlocked } from "@/lib/dal/lesson-ids"

// The player runs full-window, without the sidebar or tabs (§8.1, WF-D).
// For an unlocked learner it also clears the drafts of lessons that are gone
// (v2.3 D48); the list of ids is rendered for no one else. It does not send a
// locked learner to /unlock: its not-found page is shown to anyone.
export default async function PlayerLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const ids = await lessonIdsIfUnlocked()
  return (
    <div className="flex min-h-svh flex-col">
      {children}
      {ids && <ClearGoneDrafts ids={ids} />}
    </div>
  )
}
