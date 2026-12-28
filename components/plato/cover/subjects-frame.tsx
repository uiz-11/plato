"use client"

import { ShellFrame, SubjectsColumn } from "@/components/plato/shell-frame"
import { useWords } from "@/components/plato/words"
import { SidebarProvider } from "@/components/ui/sidebar"

import type { Phase } from "./cover"

export function SubjectsFrame({ phase }: { phase: Phase }) {
  const w = useWords()
  return (
    <SidebarProvider keyboardShortcut={false}>
      <ShellFrame>
        <SubjectsColumn>
          {phase !== "frame" && (
            // 12 below the title (wireframes C).
            <p
              role="status"
              data-slot="cover-wait"
              className={
                phase === "late"
                  ? "mt-1 text-center text-xs"
                  : "mt-1 text-center text-xs text-muted-foreground"
              }
            >
              {w[phase === "late" ? "phone.cantReachPlato" : "names.loading"]}
            </p>
          )}
        </SubjectsColumn>
      </ShellFrame>
    </SidebarProvider>
  )
}
