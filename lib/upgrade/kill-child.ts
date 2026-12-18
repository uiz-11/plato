// A child process for courses.test.ts: runs the upgrade on a data folder and
// kills itself with SIGKILL at the k-th call of one stop point (D36).
import { openDb } from "../db/client.ts"
import { migrate } from "../db/migrate.ts"
import { upgradeCourses, type StopPoint } from "./courses.ts"

const [dataDir, point, k] = process.argv.slice(2)
let seen = 0
upgradeCourses({
  dataDir,
  previous: "abc123def456",
  now: () => Date.UTC(2026, 11, 20, 10, 0, 0),
  zone: "UTC",
  migrate: (path) => {
    const db = openDb(path)
    try {
      migrate(db)
    } finally {
      db.$client.close()
    }
  },
  stop: (p: StopPoint) => {
    if (p === point && ++seen === Number(k))
      process.kill(process.pid, "SIGKILL")
  },
})
