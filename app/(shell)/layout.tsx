import { ConnectionPrompts } from "@/components/plato/chatgpt/connection-prompts"
import { ClearGoneDrafts } from "@/components/plato/clear-gone-drafts"
import { ClearOldPlayer } from "@/components/plato/clear-old-player"
import {
  AppSidebar,
  PhoneHeader,
  PhoneTabs,
} from "@/components/plato/shell-nav"
import { SidebarProvider } from "@/components/ui/sidebar"
import { getConnection } from "@/lib/dal/chatgpt"
import { getDb } from "@/lib/db/client"
import { hasSubject } from "@/lib/dal/subjects"
import { tutorDeps } from "@/lib/tutor/app"
import { lessonIds } from "@/lib/teacher/lessons"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

// Shell chrome (§8.1): the sidebar on desktop; on phone, a header with "+"
// for a new subject and bottom tabs for Today and Settings (v2 D130). Every
// shell page can show the one-time ChatGPT prompts (spec FR-005).
export default async function ShellLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const connection = await getConnection()
  const w = words(getLanguage())
  return (
    // The sidebar never collapses, so Cmd/Ctrl+B stays the browser's.
    <SidebarProvider keyboardShortcut={false}>
      <ConnectionPrompts
        offer={
          !connection.offerSeen &&
          connection.state === "not_connected" &&
          connection.registrations.length === 0
        }
        notice={connection.showPlanNotice}
        local={connection.local}
        connected={tutorDeps().connection.activeRegistrationId() !== null}
        hasSubject={hasSubject()}
      >
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm focus-ring focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {w["names.skipToContent"]}
        </a>
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col bg-background">
          <PhoneHeader />
          {/* Bottom padding keeps content clear of the phone tabs: their
            height, 1px top border and the safe area (globals.css). */}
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
        {/* The page has checked the passcode (getConnection) (v2.3 D48). */}
        <ClearGoneDrafts ids={lessonIds(getDb())} />
      </ConnectionPrompts>
    </SidebarProvider>
  )
}
