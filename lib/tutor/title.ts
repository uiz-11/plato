// The lesson page's header (v2 wireframes, the C table; decision D77).

import { words } from "@/components/plato/tutor/words"

/** "New subject" until the tutor has named it, then its name, and "· Lesson N" once the lesson starts. */
export function lessonTitle(
  name: string | null,
  number: number,
  started: boolean
): string {
  if (name === null) return words.newSubject
  return started ? `${name} · ${words.lesson} ${number}` : name
}
