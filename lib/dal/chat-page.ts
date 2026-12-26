import "server-only"

// What the chat's page starts from (v3 D61): its newest messages and its
// state. The page then follows the stream from the last one it was given.

import { eq } from "drizzle-orm"

import { requireLearner } from "@/lib/auth/learner"
import { getDb } from "@/lib/db/client"
import { lesson } from "@/lib/db/schema"
import { timeZone } from "@/lib/clock"
import { chatState, type ChatState } from "@/lib/teacher/actions"
import { partBefore } from "@/lib/teacher/chat"

export interface ChatPageData {
  entries: ReturnType<typeof partBefore>
  state: ChatState
  subjectId: string
  /** The zone of the times and dates on the page. */
  zone: string
}

export async function getChatPage(id: string): Promise<ChatPageData | null> {
  await requireLearner()
  const db = getDb()
  const state = chatState(db, id)
  if (!state) return null
  // The chat has a state, so its row is there.
  const { subjectId } = db
    .select({ subjectId: lesson.subjectId })
    .from(lesson)
    .where(eq(lesson.id, id))
    .get()!
  return { entries: partBefore(db, id), state, subjectId, zone: timeZone() }
}
