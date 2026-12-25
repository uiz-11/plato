import "server-only"

import { getChatGPT } from "@/lib/chatgpt/app"
import { now } from "@/lib/clock"
import { getDb } from "@/lib/db/client"
import { testHooksEnabled } from "@/lib/test-hooks"

import type { CallDeps } from "./call"
import { LOOKUPS } from "./tools"

/** The app's calls: its database, its ChatGPT connection, its clock. */
export function tutorDeps(): CallDeps {
  return {
    db: getDb(),
    connection: getChatGPT(),
    now,
    lookups: LOOKUPS,
    // A test of something else keeps preparing out of its way.
    prepare: !(testHooksEnabled() && process.env.PLATO_NO_PREPARE === "1"),
  }
}
