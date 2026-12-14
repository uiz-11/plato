import "server-only"

import type { ViewCorrection } from "@/lib/content/corrections-view"
import {
  exerciseCorrection,
  lessonCorrections,
} from "@/lib/content/lesson-corrections"
import { getCourse } from "@/lib/content/load"

/**
 * What a brief needs to draw a lesson's corrections (v1.5 T003, D25): the
 * lesson's `.md` text, to place each passage, and the corrections. Nothing for
 * a lesson with none, so a brief with no `corrections.yaml` is as it was.
 */
export function briefCorrections(
  courseId: string,
  lessonId: string
): { markdown?: string; corrections?: ViewCorrection[] } {
  const course = getCourse(courseId)
  const loaded = course?.lessonsById.get(lessonId)
  if (!course || !loaded) return {}
  const corrections = lessonCorrections(course, lessonId)
  return corrections.length ? { markdown: loaded.brief, corrections } : {}
}

/** The correction an affected exercise shows (v1.5 D35); nothing for any other. */
export function exerciseCorrectionOf(
  courseId: string,
  lessonId: string,
  exercise: { id: string; affectedAt?: string }
): { correction?: ExerciseCorrection } {
  if (!exercise.affectedAt) return {}
  const course = getCourse(courseId)
  const found = course && exerciseCorrection(course, lessonId, exercise.id)
  return found ? { correction: found } : {}
}

export type ExerciseCorrection = NonNullable<
  ReturnType<typeof exerciseCorrection>
>
