// A lesson whose subject was deleted, as the page and the tab learn of it
// (v2.3 decisions D40, D43 to D46). Client-side; no server imports.

import { draftKey } from "./draft"
import { draftStore } from "./draft-store"
import { pictureStore } from "./picture-store"

/** The body of the 404 that the chat's actions answers for a missing chat. */
export const GONE_ERROR = "No such lesson"

/**
 * Whether an answer to one of the lesson's own requests says it is gone: 404
 * with `{ error: "No such lesson" }`. Any other 404 is not, so a bare 404 from
 * a server mid-update throws nothing away (D43).
 */
export async function isGone(
  res: Response,
  /** A chat answers with words of its own (v3 D63). */
  error = GONE_ERROR
): Promise<boolean> {
  if (res.status !== 404) return false
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null
  return body?.error === error
}

/** The tab's mark that it had the lesson open: an id, no text (D45). */
export const openMarkKey = (lessonId: string) => `plato.v2.open.${lessonId}`

export function markOpen(lessonId: string): void {
  try {
    sessionStorage.setItem(openMarkKey(lessonId), "1")
  } catch {
    // No mark: a reload then shows v2.1's not-found page.
  }
}

export function hasOpenMark(lessonId: string): boolean {
  try {
    return sessionStorage.getItem(openMarkKey(lessonId)) !== null
  } catch {
    return false
  }
}

/** The name the chat showed last in this tab, for its frame (v3.2 D63). */
export const nameKey = (chatId: string) => `plato.v3.name.${chatId}`

export function saveName(chatId: string, name: string | null): void {
  try {
    if (name === null) sessionStorage.removeItem(nameKey(chatId))
    else sessionStorage.setItem(nameKey(chatId), name)
  } catch {
    // The frame then says New subject.
  }
}

export function savedName(chatId: string): string | null {
  try {
    return sessionStorage.getItem(nameKey(chatId))
  } catch {
    return null
  }
}

/** The tab's mark that a recording is under way in the chat (v3.1 plan: Interrupted). */
export const voiceMarkKey = (chatId: string) => `plato.v3.voice.${chatId}`

/** Removes what this device keeps of the lesson: its draft and pictures, its last send, the marks (D44). */
export function forgetLesson(lessonId: string): void {
  draftStore(lessonId).set("")
  pictureStore(lessonId).clear()
  for (const key of [
    `${draftKey(lessonId)}.send`,
    openMarkKey(lessonId),
    voiceMarkKey(lessonId),
    nameKey(lessonId),
  ])
    try {
      sessionStorage.removeItem(key)
    } catch {
      // Nothing kept there then.
    }
}

const DRAFT_KEY = /^plato\.v2\.draft\.([0-9a-f-]{36})(\.send)?$/

/** The lessons and chats this storage keeps unsent text or a last send for. */
export function unsentIds(storage: Storage): string[] {
  const ids = new Set<string>()
  for (let i = 0; i < storage.length; i++) {
    const m = DRAFT_KEY.exec(storage.key(i) ?? "")
    if (m) ids.add(m[1])
  }
  return [...ids]
}

/**
 * Removes the drafts, and their last sends, of lessons that no longer exist
 * (v2.3 D48): only keys of a lesson id's shape, so `plato.v2.draft.new` and
 * the tabs' marks stay. Returns the keys removed.
 */
export function clearGoneDrafts(
  storage: Storage,
  ids: ReadonlySet<string>
): string[] {
  const gone: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    const m = key ? DRAFT_KEY.exec(key) : null
    if (key && m && !ids.has(m[1])) gone.push(key)
  }
  for (const key of gone) storage.removeItem(key)
  return gone
}
