import { ClearGoneDrafts } from "@/components/plato/clear-gone-drafts"
import { ClearOldPlayer } from "@/components/plato/clear-old-player"
import { ShellFrame } from "@/components/plato/shell-frame"
import { SidebarProvider } from "@/components/ui/sidebar"
import { requireLearner } from "@/lib/auth/learner"
import { getDb } from "@/lib/db/client"
import { lessonIds } from "@/lib/teacher/lessons"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

// The shell around Subjects and Settings (v3 D105, D111). The chat page is
// outside this group: it is the full screen.
export default async function ShellLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  await requireLearner()
  const w = words(getLanguage())
  return (
    <SidebarProvider keyboardShortcut={false}>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm focus-ring focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        {w["names.skipToContent"]}
      </a>
      <ShellFrame id="main">{children}</ShellFrame>
      <ClearOldPlayer />
      {/* requireLearner has checked the passcode (v2.3 D48). */}
      <ClearGoneDrafts ids={lessonIds(getDb())} />
    </SidebarProvider>
  )
}
