"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  HouseIcon,
  PlusIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"

import { useStartSubject } from "./chatgpt/connection-prompts"
import { useNewSubject } from "./teacher/use-new-subject"
import { useWords } from "./words"
import { ThemeButton } from "./theme-button"

// The shell's navigation (v2 D130): a sidebar on desktop, and on phone a
// header with "+" and bottom tabs for Today and Settings. Both are rendered;
// CSS at the `md` breakpoint (768px, as in `useIsMobile`) shows one, so
// nothing shifts after hydration.
//
// Today and Settings are places; a new subject is an action, so it is a
// button outside the nav.

interface NavItem {
  href: string
  /** The list key of its name. */
  label: "today.today" | "names.settings" | "subjects.title"
  icon: LucideIcon
}

const TODAY: NavItem = { href: "/", label: "today.today", icon: HouseIcon }
const SETTINGS: NavItem = {
  href: "/settings",
  label: "names.settings",
  icon: SettingsIcon,
}

// Until the switch-over the chat has places of its own (v3 D105, D111).
const SUBJECTS: NavItem = {
  href: "/chat",
  label: "subjects.title",
  icon: HouseIcon,
}
const CHAT_SETTINGS: NavItem = { ...SETTINGS, href: "/chat/settings" }

/** The two places of the shell, and what **+** does. */
function useShell(chat: boolean) {
  const lesson = useStartSubject()
  const subject = useNewSubject()
  return chat
    ? { home: SUBJECTS, settings: CHAT_SETTINGS, start: subject }
    : { home: TODAY, settings: SETTINGS, start: lesson }
}

/**
 * Whether `href` is the current section. A subject's pages belong to Today,
 * where the subject is listed; both Settings tabs belong to Settings.
 */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/chat") return pathname === href
  if (href === "/") return pathname === "/" || pathname.startsWith("/subject/")
  return pathname === href || pathname.startsWith(`${href}/`)
}

function useCurrent(href: string) {
  const pathname = usePathname()
  return isActive(pathname, href)
}

/** The "Plato" wordmark, linking to the first page. 44px tall (WF-I). */
function Wordmark({ href }: { href: string }) {
  return (
    <Link
      href={href}
      data-slot="wordmark"
      className="inline-flex min-h-11 w-fit items-center rounded-md px-2 text-base font-semibold focus-ring"
    >
      Plato
    </Link>
  )
}

function SidebarLink({ item }: { item: NavItem }) {
  const w = useWords()
  const current = useCurrent(item.href)
  const Icon = item.icon
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={current}
        // An indicator bar and weight as well as the shade (WF-J).
        className="relative data-active:font-semibold data-active:before:absolute data-active:before:inset-y-1.5 data-active:before:left-0 data-active:before:w-0.5 data-active:before:rounded-full data-active:before:bg-sidebar-accent-foreground"
        render={
          <Link href={item.href} aria-current={current ? "page" : undefined} />
        }
      >
        <Icon aria-hidden />
        <span>{w[item.label]}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/**
 * Desktop sidebar: Today, then "+ New subject", and Settings at the bottom,
 * with the light and dark button beside it (v1.6 FR-011).
 */
export function AppSidebar({ chat = false }: { chat?: boolean }) {
  const w = useWords()
  const { home, settings, start } = useShell(chat)
  return (
    <Sidebar
      collapsible="none"
      className="sticky top-0 hidden h-svh border-r md:flex"
    >
      <SidebarHeader>
        <Wordmark href={home.href} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <nav aria-label={w["names.main"]}>
              <SidebarMenu>
                <SidebarLink item={home} />
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <button
            type="button"
            onClick={start}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "justify-start focus-visible:ring-ring"
            )}
          >
            <PlusIcon aria-hidden />
            {w["names.newSubject"]}
          </button>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <div className="flex items-center gap-1">
          <SidebarMenu className="min-w-0 flex-1">
            <SidebarLink item={settings} />
          </SidebarMenu>
          <ThemeButton />
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}

/**
 * Phone header: the wordmark, the light and dark button (v1.6 FR-011) and "+"
 * for a new subject. It keeps the wordmark rather than the page title; pages
 * carry their own heading (§9.4).
 */
export function PhoneHeader({ chat = false }: { chat?: boolean }) {
  const w = useWords()
  const { home, start } = useShell(chat)
  return (
    <header
      data-slot="phone-header"
      className="sticky top-0 z-20 flex h-(--phone-header-h) items-center justify-between border-b bg-background/95 px-2 backdrop-blur supports-backdrop-filter:bg-background/80 md:hidden"
    >
      <Wordmark href={home.href} />
      <div className="flex items-center">
        <ThemeButton />
        <button
          type="button"
          onClick={start}
          aria-label={w["names.newSubject"]}
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon-lg" }),
            "size-11 focus-visible:ring-ring"
          )}
        >
          <PlusIcon className="size-5" aria-hidden />
        </button>
      </div>
    </header>
  )
}

function TabLink({ item }: { item: NavItem }) {
  const w = useWords()
  const current = useCurrent(item.href)
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      aria-current={current ? "page" : undefined}
      className={cn(
        // Inset, so the ring isn't clipped by the fixed bar.
        "relative flex min-h-(--phone-tabs-h) flex-1 flex-col items-center justify-center gap-1 text-xs text-muted-foreground focus-ring focus-visible:ring-inset",
        // A short bar and weight as well as the shade (WF-J).
        current &&
          "font-semibold text-foreground before:absolute before:top-0 before:left-1/2 before:h-0.5 before:w-8 before:-translate-x-1/2 before:rounded-full before:bg-foreground"
      )}
    >
      <Icon className="size-5" aria-hidden />
      {w[item.label]}
    </Link>
  )
}

/** Phone bottom tabs: Today and Settings (v2 D130). */
export function PhoneTabs({ chat = false }: { chat?: boolean }) {
  const w = useWords()
  const { home, settings } = useShell(chat)
  return (
    <nav
      aria-label={w["names.main"]}
      data-slot="phone-tabs"
      className="fixed inset-x-0 bottom-0 z-20 flex border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <TabLink item={home} />
      <TabLink item={settings} />
    </nav>
  )
}
