// What the delete dialogs list, read with the page (v1.4 D49–D51).

import { and, count, eq, inArray, isNotNull } from "drizzle-orm"

import { ACTIVE_BUILD_STATES } from "@/lib/builder/types"
import type { LoadedCourse } from "@/lib/content/load"
import type { CourseDeletion } from "@/lib/courses/delete-copy"
import {
  answerNote,
  attempt,
  build,
  conceptSchedule,
  courseRequest,
  guessAnswer,
  lessonProgress,
} from "@/lib/db/schema"

import type { Conn } from "./load"

/**
 * **Delete course…** is offered for a course built in the app whose request
 * the operator does not hold (D49); null otherwise.
 */
export function courseDeletion(
  db: Conn,
  course: Pick<LoadedCourse, "id" | "origin" | "lessonCount" | "published">
): CourseDeletion | null {
  if (course.origin !== "built") return null
  const entry = course.published
  if (!entry?.requestId) return null
  const request = db
    .select({ held: courseRequest.operatorReservedAt })
    .from(courseRequest)
    .where(eq(courseRequest.id, entry.requestId))
    .get()
  if (!request || request.held != null) return null

  const id = course.id
  const n = (q: { n: number } | undefined) => q?.n ?? 0
  const completed = db
    .select({ n: count() })
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.courseId, id),
        isNotNull(lessonProgress.completedAt)
      )
    )
    .get()
  const attempts = db
    .select({ n: count() })
    .from(attempt)
    .where(eq(attempt.courseId, id))
    .get()
  const guesses = db
    .select({ n: count() })
    .from(guessAnswer)
    .where(eq(guessAnswer.courseId, id))
    .get()
  const notes = db
    .select({ n: count() })
    .from(answerNote)
    .where(eq(answerNote.courseId, id))
    .get()
  const concepts = db
    .select({ n: count() })
    .from(conceptSchedule)
    .where(eq(conceptSchedule.courseId, id))
    .get()
  // A lesson or checkpoint build names its course from the start (v1.2 D13).
  const active = db
    .select({ n: count() })
    .from(build)
    .where(
      and(
        eq(build.courseId, id),
        inArray(build.state, [...ACTIVE_BUILD_STATES])
      )
    )
    .get()
  return {
    requestId: entry.requestId,
    lessons: course.lessonCount,
    completed: n(completed),
    answered: n(attempts) + n(guesses) > 0,
    notes: n(notes),
    concepts: n(concepts),
    building: n(active) > 0,
  }
}
