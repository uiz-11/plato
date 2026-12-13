// The corrections to one lesson as its brief shows them (v1.5 T003, D25): each
// passage's range in the lesson's `.md`, what is right as an inline sentence,
// and the source's number on the Sources tab.

import type { ViewCorrection } from "./corrections-view"
import type { LoadedCourse } from "./load"
import { renderInline } from "./render"

const cache = new WeakMap<LoadedCourse, Map<string, ViewCorrection[]>>()

/**
 * The corrections to `lessonId` that can be drawn: those whose passage is in
 * the brief exactly once (T002 keeps only such, so another is skipped, never
 * guessed), in the order they are in the file. Memoized with the loaded
 * course, which changes when a publication changes `built.json`.
 */
export function lessonCorrections(
  course: LoadedCourse,
  lessonId: string
): ViewCorrection[] {
  let byLesson = cache.get(course)
  if (!byLesson) cache.set(course, (byLesson = new Map()))
  const known = byLesson.get(lessonId)
  if (known) return known
  const loaded = course.lessonsById.get(lessonId)
  const out: ViewCorrection[] = []
  if (loaded)
    course.corrections
      .filter((c) => c.lesson === lessonId)
      .forEach((c, n) => {
        const start = loaded.brief.indexOf(c.passage)
        if (start < 0 || loaded.brief.indexOf(c.passage, start + 1) >= 0) return
        out.push({
          id: `correction-${n + 1}`,
          start,
          end: start + c.passage.length,
          right: renderInline(c.right, {
            sourceNumbers: course.sourceNumbers,
            lesson: loaded.lesson,
          }),
          number: course.sourceNumbers.get(c.source) ?? null,
        })
      })
  byLesson.set(lessonId, out)
  return out
}
