import type { Db } from "@/lib/db/client"
import { lesson, subject } from "@/lib/db/schema"

/** One subject `s1` named "One", with its chat `l1`, made at `at`. */
export function oneChat(
  db: Db,
  at: number,
  chat: Partial<typeof lesson.$inferInsert> = {}
): void {
  db.insert(subject)
    .values({ id: "s1", name: "One", createdAt: at, lastWorkedAt: at })
    .run()
  db.insert(lesson)
    .values({
      id: "l1",
      subjectId: "s1",
      number: 1,
      createdAt: at,
      startedAt: at,
      ...chat,
    })
    .run()
}
