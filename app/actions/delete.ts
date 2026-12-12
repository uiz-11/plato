"use server"

import { refresh } from "next/cache"
import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { deleteDeps } from "@/lib/builds/app"
import {
  deleteCourse as removeCourse,
  deleteRequest as removeRequest,
  type DeleteResult,
} from "@/lib/courses/delete"

// Deleting a course or a request, after the learner confirmed (v1.4 FR-008,
// FR-009; D46). The page opens Library on `{ ok: true }`.

const Id = z.string().min(1).max(100)

/** **Delete course…** on an app-built course's header (C1–C6). */
export async function deleteCourse(courseId: unknown): Promise<DeleteResult> {
  await requireLearner()
  const result = await removeCourse(deleteDeps(), Id.parse(courseId))
  refresh()
  return result
}

/** **Delete request…** on a request without a course (C8, C9). */
export async function deleteRequest(requestId: unknown): Promise<DeleteResult> {
  await requireLearner()
  const result = await removeRequest(deleteDeps(), Id.parse(requestId))
  refresh()
  return result
}
