// A child process for bring-across.test.ts: runs the copy and kills itself
// with SIGKILL at one stop point (D166), as kill-child.ts does for T010.
import { bringAcross, type BringStop } from "./bring-across.ts"

const [from, to, point, table] = process.argv.slice(2)
bringAcross({
  from,
  to,
  stop: (p: BringStop, t?: string) => {
    if (p === point && (table === undefined || t === table))
      process.kill(process.pid, "SIGKILL")
  },
})
