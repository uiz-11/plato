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
