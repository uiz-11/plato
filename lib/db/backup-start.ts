import "server-only"

import { dbPath } from "./client"
import { checkMs, getDailyBackup } from "./daily-backup"

/** The service's daily backup (v1.6 FR-008), begun at start-up. */
export function startDailyBackup(): void {
  if (process.env.PLATO_SERVICE !== "1") return
  getDailyBackup(dbPath()).start(checkMs())
}
