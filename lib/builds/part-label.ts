// How the learner reads about a lesson or checkpoint build (v1.2 D45): by its
// target, "Lesson 3: Why leap years exist" or "Checkpoint 1: The calendar",
// wherever a whole-course build shows its request.

import type { PartKind } from "@/lib/builder/types"
import { getCourse, type LoadedCourse } from "@/lib/content/load"
import { checkpointNumber, lessonNumber } from "@/lib/engine/status"

/** The name of a part of `courseId`, for build lists, pages and notices. */
export type PartNamer = (courseId: string, kind: PartKind, id: string) => string

export function partLabel(
  course: LoadedCourse | null,
  kind: PartKind,
  id: string
): string {
  try {
    if (course && kind === "lesson") {
      const title = course.outline.find((l) => l.id === id)?.title
      if (title) return `Lesson ${lessonNumber(course.course, id)}: ${title}`
    }
    if (course && kind === "checkpoint") {
      const title = course.course.modules.find((m) => m.id === id)?.title
      if (title)
        return `Checkpoint ${checkpointNumber(course.course, id)}: ${title}`
    }
  } catch {
    // A course that changed under the build: the plain name still reads.
  }
  return kind === "lesson" ? "A lesson" : "A checkpoint"
}

/** Names parts from the catalog. */
export const catalogPartName: PartNamer = (courseId, kind, id) =>
  partLabel(getCourse(courseId), kind, id)

/**
 * A part build's progress over its own stages, Write to Publish: the three
 * stages before Write stay _Waiting_ and count for nothing (D45).
 */
export function partProgress(progress: number): number {
  return Math.max(0, Math.min(1000, (progress - 500) * 2))
}
