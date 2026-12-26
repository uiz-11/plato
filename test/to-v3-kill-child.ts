// A child process for lib/upgrade/to-v3.test.ts: runs the removal on the given
// database and sign-in folder, and kills itself with SIGKILL at the k-th call
// of one stop point (v3 D118).
import { removeBeforeV3 } from "../lib/upgrade/to-v3.ts"

const [dbPath, credentialsDir, point, k] = process.argv.slice(2)
let seen = 0
removeBeforeV3({
  dbPath,
  credentialsDir,
  stop: (p) => {
    if (p === point && ++seen === Number(k))
      process.kill(process.pid, "SIGKILL")
  },
})
