"use client"

import { createContext, useContext, type ReactNode } from "react"

import { words, type Language, type Words } from "@/lib/words"

// The language for client components (v2.1 D9, D17). The root layout reads the
// saved one and gives it here; a refresh after a pick gives the new one.

const Ctx = createContext<Language>("en")

export function LanguageProvider({
  language,
  children,
}: {
  language: Language
  children: ReactNode
}) {
  return <Ctx.Provider value={language}>{children}</Ctx.Provider>
}

export const useLanguage = (): Language => useContext(Ctx)

/** The list in the page's language. */
export function useWords(): Words {
  return words(useLanguage())
}
