import "server-only"

// The builds a learner's step queues by itself (v1.2 FR-003, D44): entering a
// lesson queues the next one and any ready checkpoint; starting a session
// checks its course's checkpoints. Nothing is queued, and nothing is shown,
// when the connection cannot build; a failure here never fails the step.

import type { Conn } from "@/lib/builder/store"
import { getRunner } from "@/lib/builds/app"
import { queueOnLessonStart, queueReadyCheckpoints } from "@/lib/builds/follow"
import { getChatGPT } from "@/lib/chatgpt/app"
import type { LoadedCourse } from "@/lib/content/load"

import { readBuildBlock } from "./chatgpt"

/** The registration new builds use, or null when ChatGPT cannot build now. */
function buildingRegistration(): string | null {
  if (readBuildBlock() !== null) return null
  return getChatGPT().status().active?.id ?? null
}

/**
 * In the caller's transaction: on entering `lessonId`, its next lesson and
 * ready checkpoints; with no lesson, ready checkpoints only.
 */
export function queueFollowUps(
  tx: Conn,
  course: LoadedCourse,
  lessonId: string | null,
  at: number
): void {
  if (!course.course.lessonOutlines) return
  try {
    const registrationId = buildingRegistration()
    if (!registrationId) return
    if (lessonId) queueOnLessonStart(tx, course, lessonId, registrationId, at)
    else
      queueReadyCheckpoints(
        tx,
        course,
        course.course.modules.map((m) => m.id),
        registrationId,
        at
      )
    // The runner looks again once this commits; it polls anyway.
    queueMicrotask(() => getRunner().poke())
  } catch (error) {
    console.error("Couldn't queue the next lesson or checkpoint", error)
  }
}
