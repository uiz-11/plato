// A draft in the browser's `localStorage` (v2 decision D18), read by the page
// as an external store. It tells only this page of a change, not the other
// tabs: a tab that is being typed in must not have its box changed under it.

import { draftKey } from "./draft"

const listeners = new Set<() => void>()
// For a browser that will not give storage: the draft lives while the page does.
const memory = new Map<string, string>()

export interface DraftStore {
  subscribe: (listener: () => void) => () => void
  get: () => string
  set: (text: string) => void
}

export function draftStore(lessonId: string): DraftStore {
  const key = draftKey(lessonId)
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get() {
      try {
        const saved = localStorage.getItem(key)
        if (saved !== null) return saved
      } catch {
        // Fall back to memory.
      }
      return memory.get(key) ?? ""
    },
    set(text) {
      if (text) memory.set(key, text)
      else memory.delete(key)
      try {
        if (text) localStorage.setItem(key, text)
        else localStorage.removeItem(key)
      } catch {
        // Memory has it.
      }
      for (const l of listeners) l()
    },
  }
}
