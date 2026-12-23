"use client"

import { MoonIcon, SunIcon } from "lucide-react"
import { useTheme } from "next-themes"

import { useWords } from "@/components/plato/words"
import { Button } from "@/components/ui/button"

/**
 * Switches between light and dark in one press (v1.6 FR-011). The icon and the
 * name are those of what a press gives. Both are rendered and CSS shows one, as
 * the server doesn't know which the browser has.
 */
export function ThemeButton() {
  const w = useWords()
  const { resolvedTheme, systemTheme, setTheme } = useTheme()
  function toggle() {
    const next = resolvedTheme === "dark" ? "light" : "dark"
    // Back at what the device shows, Plato follows the device again.
    setTheme(next === systemTheme ? "system" : next)
  }
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggle}
      className="size-11 shrink-0 focus-visible:ring-ring md:size-8"
    >
      <MoonIcon aria-hidden className="size-5 md:size-4 dark:hidden" />
      <SunIcon aria-hidden className="hidden size-5 md:size-4 dark:block" />
      <span className="sr-only dark:hidden">{w["names.switchToDark"]}</span>
      <span className="sr-only hidden dark:inline">
        {w["names.switchToLight"]}
      </span>
    </Button>
  )
}
