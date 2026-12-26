import { ClearGoneDrafts } from "@/components/plato/clear-gone-drafts"
import { ClearOldPlayer } from "@/components/plato/clear-old-player"
import {
  AppSidebar,
  PhoneHeader,
  PhoneTabs,
} from "@/components/plato/shell-nav"
import { NewSubjectProvider } from "@/components/plato/teacher/new-subject"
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
      <NewSubjectProvider>
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm focus-ring focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {w["names.skipToContent"]}
        </a>
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col bg-background">
          <PhoneHeader />
          <main
            id="main"
            tabIndex={-1}
            className="flex flex-1 flex-col pb-[calc(var(--phone-tabs-h)+1px+env(safe-area-inset-bottom))] outline-none md:pb-0"
          >
            {children}
          </main>
          <PhoneTabs />
        </div>
        <ClearOldPlayer />
        {/* requireLearner has checked the passcode (v2.3 D48). */}
        <ClearGoneDrafts ids={lessonIds(getDb())} />
      </NewSubjectProvider>
    </SidebarProvider>
  )
}
