// Which lesson's reread sheet is open in Syllabus, and where it opens (v1.5
// T003, D28): the lesson's title opens it at the top, its corrections mark at
// the first correction, so the two buttons, in different cells of the row,
// share one sheet.

import { useSyncExternalStore } from "react"

export type RereadState = {
  lessonId: string | null
  /** "top": from the top. "correction": at the first correction's block. */
  mode: "top" | "correction"
  /** The button that opened it, for focus to return to. */
  opener: HTMLElement | null
}

let state: RereadState = { lessonId: null, mode: "top", opener: null }
const listeners = new Set<() => void>()

const set = (next: RereadState) => {
  state = next
  listeners.forEach((l) => l())
}

export const openReread = (
  lessonId: string,
  mode: RereadState["mode"],
  opener: HTMLElement
) => set({ lessonId, mode, opener })

/** The button that opened the sheet last, for focus to return to. */
export const rereadOpener = () => state.opener

/** Closes the sheet; the opener stays, for focus to return to. */
export const closeReread = () => set({ ...state, lessonId: null })

const closed: RereadState = { lessonId: null, mode: "top", opener: null }

export function useReread(): RereadState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    () => state,
    () => closed
  )
}
