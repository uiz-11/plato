import "server-only"

import { homedir } from "node:os"
import { dirname } from "node:path"

import { now, timeZone } from "@/lib/clock"
import { testHooksEnabled } from "@/lib/test-hooks"
import { dbPath, getDb } from "@/lib/db/client"

import type { ChatDeps } from "./actions"
import { PROGRAM } from "./claude"

/** The app's chats: its database, its clock and the teacher on this computer. */
export function chatDeps(): ChatDeps {
  return {
    db: getDb(),
    now,
    zone: timeZone(),
    teacher: {
      program: process.env.PLATO_CLAUDE || PROGRAM,
      teacher: process.env.PLATO_TEACHER,
      // A test does not wait 3 minutes to see an answer run out of time.
      timeoutMs:
        (testHooksEnabled() && Number(process.env.PLATO_ANSWER_MS)) ||
        undefined,
      home: homedir(),
      dataDir: dirname(dbPath()),
    },
    // The server itself: `PORT` as the service and `next dev` set it.
    address: `http://127.0.0.1:${process.env.PORT || 3000}/api/teacher-tools`,
  }
}
