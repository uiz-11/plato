import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { SidebarProvider } from "@/components/ui/sidebar"

import { AppSidebar, isActive, PhoneHeader, PhoneTabs } from "./shell-nav"

// The shell's navigation (v2 D130, v3 D111): Subjects and Settings, and a
// button for a new subject.

const pathname = vi.hoisted(() => ({ current: "/" }))
vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}))

const html = (node: React.ReactNode) => renderToStaticMarkup(node)

describe("isActive", () => {
  it.each([
    ["/", "/", true],
    ["/chat/c1", "/", false],
    ["/settings", "/", false],
    ["/settings", "/settings", true],
    ["/settings/x", "/settings", true],
    ["/", "/settings", false],
    ["/settingsx", "/settings", false],
  ])("%s, %s → %s", (path, href, want) => {
    expect(isActive(path, href)).toBe(want)
  })
})

describe("shell nav", () => {
  it("marks the current page in the sidebar: Subjects and Settings, and no Library", () => {
    pathname.current = "/settings"
    const out = html(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    )
    expect(out).toContain('aria-label="Main"')
    expect(out.match(/aria-current="page"/g)).toHaveLength(1)
    expect(out).toMatch(
      /href="\/settings"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/settings"/
    )
    const nav = out.slice(out.indexOf("<nav"), out.indexOf("</nav>"))
    expect(nav).toContain(">Subjects<")
    expect(nav).not.toContain("Library")
    // A new subject is an action after the nav, not a place in it.
    expect(nav).not.toContain("New subject")
    expect(out).toMatch(/<button[^>]*>.*New subject/)
    expect(out).not.toMatch(/Library|New request|href="\/new"/)
  })

  it("has two phone tabs, Subjects and Settings, and a + for a new subject", () => {
    pathname.current = "/"
    const tabs = html(<PhoneTabs />)
    expect(tabs.match(/<a /g)).toHaveLength(2)
    expect(tabs).toContain("Subjects")
    expect(tabs).toContain("Settings")
    expect(tabs).not.toContain("Library")
    const header = html(<PhoneHeader />)
    expect(header).toContain('aria-label="New subject"')
    expect(header).not.toMatch(/href="\/new"|New request/)
  })
})
