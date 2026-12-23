// The lesson page's header (v2 wireframes, the C table; decision D77).

import type { Words } from "@/lib/words"

/** "New subject" until the tutor has named it, then its name, and "· Lesson N" once the lesson starts. */
export function lessonTitle(
  w: Words,
  name: string | null,
  number: number,
  started: boolean
): string {
  if (name === null) return w["lesson.newSubject"]
  return started ? w["lesson.subjectLesson"](name, number) : name
}

/**
 * The header as two parts (v2.1 D46): the subject's name, which the page cuts
 * with "…" when it is long, and the rest (" · 第 1 课"), which stays whole.
 * `name + rest` is `lessonTitle`.
 */
export function lessonHeader(
  w: Words,
  name: string | null,
  number: number,
  started: boolean
): { name: string; rest: string } {
  const all = lessonTitle(w, name, number, started)
  if (name === null || !started) return { name: all, rest: "" }
  return { name, rest: all.slice(name.length) }
}
