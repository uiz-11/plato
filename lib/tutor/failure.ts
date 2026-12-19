// What a failed call is called (v2 plan: Failures). Shared by a lesson's turn
// and by the work after it, so both sort an error the same way.

import {
  isConnectionUnavailable,
  pauseReasonOf,
} from "@/lib/chatgpt/connection"
import type { LessonFailure } from "@/lib/db/schema"

const FAILURE_LINE: Record<string, LessonFailure> = {
  usage_limit: "usage_limit",
  not_eligible: "cannot_use",
  access_lost: "cannot_use",
  different_account: "cannot_use",
}

/** The line a failure shows under the box (plan: Failures). */
export function failureOf(error: unknown): LessonFailure {
  const pause = pauseReasonOf(error)
  if (pause) return FAILURE_LINE[pause] ?? "cannot_use"
  if (isConnectionUnavailable(error)) return "cannot_use"
  return "could_not_finish"
}
