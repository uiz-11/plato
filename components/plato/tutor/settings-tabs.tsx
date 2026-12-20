"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { useWords } from "@/components/plato/words"
import { cn } from "@/lib/utils"

/** The two tabs of Settings, each with its own address (wireframes F; v2 D50, D61). */
export function SettingsTabs() {
  const path = usePathname()
  const W = useWords()
  const tabs = [
    { href: "/settings/preferences", label: W["preferences.preferences"] },
    { href: "/settings/connections", label: W["preferences.connections"] },
  ]
  return (
    <nav aria-label={W["preferences.settings"]} className="flex gap-1 border-b">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={path === t.href ? "page" : undefined}
          className={cn(
            "-mb-px min-h-11 border-b-2 px-3 py-2 text-sm font-medium focus-ring md:min-h-9",
            path === t.href
              ? "border-foreground text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}
