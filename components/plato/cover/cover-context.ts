"use client"

// What the pages tell the cover (v3.2 plan: Changing pages). Apart from the
// cover itself, so the parts the frames are made of can import it.

import { createContext, useContext } from "react"

export interface Cover {
  /** A chat was asked for: its frame shows at once. */
  toChat: (chatId: string, name: string | null) => void
  /** Subjects was asked for from a chat. */
  toSubjects: () => void
  /** Another page was asked for from a frame that shows: it is waited for (D61). */
  instead: (path: string) => void
}

export const CoverContext = createContext<Cover>({
  toChat: () => {},
  toSubjects: () => {},
  instead: () => {},
})

export const useCover = () => useContext(CoverContext)

/** The page a frame stands for, so the shell marks it and not the one under. */
export const FramePath = createContext<string | null>(null)
