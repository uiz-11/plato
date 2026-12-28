"use client"

// What stands around Subjects and Settings, for the pages and for the frame of
// Subjects (v3.2 D60).

import type { ReactNode } from "react"

import {
  AppSidebar,
  PhoneHeader,
  PhoneTabs,
} from "@/components/plato/shell-nav"
import { useWords } from "@/components/plato/words"
import { keepEnd } from "@/lib/words/fit"

export function ShellFrame({
  id,
  children,
}: {
  /** The page's own `main`, which the skip link leads to. */
  id?: string
  children: ReactNode
}) {
  return (
    <>
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <PhoneHeader />
        <main
          id={id}
          tabIndex={-1}
          className="flex flex-1 flex-col pb-[calc(var(--phone-tabs-h)+1px+env(safe-area-inset-bottom))] outline-none md:pb-0"
        >
          {children}
        </main>
        <PhoneTabs />
      </div>
    </>
  )
}

/** The column of Subjects under its title. */
export function SubjectsColumn({ children }: { children: ReactNode }) {
  const w = useWords()
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col p-4 md:p-6">
      <h1 className="mb-2 text-2xl font-semibold md:text-3xl">
        {keepEnd(w["subjects.title"])}
      </h1>
      {children}
    </div>
  )
}
