import { BuildEventsProvider } from "@/components/plato/builds/build-events"
import { BuildIndicator } from "@/components/plato/builds/build-indicator"
import { EditRequestHost } from "@/components/plato/builds/edit-request"
import { StartBuildHost } from "@/components/plato/builds/start-build"
import { ConnectionPrompts } from "@/components/plato/chatgpt/connection-prompts"
import {
  AppSidebar,
  PhoneHeader,
  PhoneTabs,
} from "@/components/plato/shell-nav"
import { SidebarProvider } from "@/components/ui/sidebar"
import { getActiveBuilds } from "@/lib/dal/builds"
import { getConnection } from "@/lib/dal/chatgpt"

// Shell chrome (§8.1): the sidebar on desktop; on phone, a header with "+"
// for New request and bottom tabs for Today and Library (WF-I). Every shell
// page can show the one-time ChatGPT prompts (spec FR-005), indicates active
// builds and shows build notices (FR-014, v1.1 WF-C).
export default async function ShellLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const [connection, builds] = await Promise.all([
    getConnection(),
    getActiveBuilds(),
  ])
  return (
    // Live build state and notices for every shell page (spec FR-014).
    <BuildEventsProvider initial={builds}>
      {/* Start-build dialogs outlive the tile that opened them (FR-012). */}
      <StartBuildHost>
        {/* The edit dialog outlives the ⋯ that opened it (v1.5 B6). */}
        <EditRequestHost>
          {/* The sidebar never collapses, so Cmd/Ctrl+B stays the browser's. */}
          <SidebarProvider keyboardShortcut={false}>
            <a
              href="#main"
              className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm focus-ring focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
            >
              Skip to content
            </a>
            <AppSidebar />
            <div className="flex min-w-0 flex-1 flex-col bg-background">
              <PhoneHeader />
              <BuildIndicator variant="phone" />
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
            <ConnectionPrompts
              offer={
                !connection.offerSeen &&
                connection.state === "not_connected" &&
                connection.registrations.length === 0
              }
              notice={connection.showPlanNotice}
              local={connection.local}
            />
          </SidebarProvider>
        </EditRequestHost>
      </StartBuildHost>
    </BuildEventsProvider>
  )
}
