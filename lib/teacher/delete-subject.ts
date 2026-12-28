// Deleting a subject (v2.3 plan: Deleting; decisions D7, D9, D12): stop its
// work, delete its row in one transaction (everything else cascades), wake its
// pages, then leave nothing of it in the files.

import { eq } from "drizzle-orm"

import { cleanUp, type CleanDeps } from "@/lib/db/clean"
import { backupRunning } from "@/lib/db/daily-backup"
import { lesson, subject } from "@/lib/db/schema"

import type { Db } from "@/lib/db/client"
import { failIfAsked, stopAt } from "../chat/delete-hooks"
import { wakeLesson } from "../chat/events"
import { REVIEWS } from "../chat/reviews"

import { endRecordingsOf } from "../speech/recordings"

import { abortChats } from "./actions"

export interface DeleteAnswer {
  status: 200 | 404 | 409 | 500
  /** `lessonIds`: its lessons, so the page forgets them in its tab (D27). */
  body: { deleted?: true; lessonIds?: string[]; error?: string }
  /** Whether `VACUUM` and the checkpoint finished; the route does not wait (D9). */
  cleaned: Promise<boolean>
}

/**
 * Deletes `subjectId`. Steps 1 to 3 run without an `await`, so no chat
 * of the subject can start between reading its lessons and the abort (D7).
 */
export function deleteSubject(
  deps: { db: Db },
  subjectId: string,
  clean: Partial<CleanDeps> = {}
): DeleteAnswer {
  const { db } = deps
  if (subjectId === REVIEWS)
    return {
      status: 409,
      body: { error: "Reviews cannot be deleted" },
      cleaned: Promise.resolve(true),
    }
  const found = db
    .select({ id: subject.id })
    .from(subject)
    .where(eq(subject.id, subjectId))
    .get()
  if (!found)
    return {
      status: 404,
      body: { error: "No such subject" },
      cleaned: Promise.resolve(true),
    }

  // 1. Its lessons, read before they are gone.
  const lessonIds = new Set(
    db
      .select({ id: lesson.id })
      .from(lesson)
      .where(eq(lesson.subjectId, subjectId))
      .all()
      .map((l) => l.id)
  )

  // 2. One transaction; the rest goes by ON DELETE CASCADE.
  try {
    db.transaction((tx) => {
      failIfAsked()
      tx.delete(subject).where(eq(subject.id, subjectId)).run()
    })
  } catch {
    // A fixed line: the error could quote the subject's rows.
    console.error("Deleting a subject failed; it is left whole.")
    return {
      status: 500,
      body: { error: "Couldn't delete" },
      cleaned: Promise.resolve(true),
    }
  }
  // Its work is stopped only once the delete has committed, so a delete that
  // failed leaves it running. Nothing here awaits, so nothing starts between.
  abortChats(lessonIds)
  endRecordingsOf(lessonIds)
  stopAt("after-commit")

  // 3. Its open pages learn of it; Today's stream drops the block.
  for (const id of lessonIds) wakeLesson(id)

  // 4. After the answer: nothing of it left in the files (D9, D11).
  const cleaned = new Promise<boolean>((resolve) =>
    setImmediate(() => {
      cleanUp(db.$client, {
        backupRunning,
        stop: stopAt,
        ...clean,
      }).then(
        (done) => {
          if (!done)
            console.error(
              "The clean-up after deleting a subject did not finish; the next start finishes it."
            )
          resolve(done)
        },
        () => resolve(false)
      )
    })
  )
  return {
    status: 200,
    body: { deleted: true, lessonIds: [...lessonIds] },
    cleaned,
  }
}
