// A child process for lib/teacher/delete-subject.test.ts: deletes subject `s1` from the
// database at the given path, with `PLATO_DELETE_STOP` set by the test, so it
// kills itself with SIGKILL at that point (v2.3 D14, SC-003).
import { openDb } from "../lib/db/client.ts"
import type { CallDeps } from "../lib/tutor/call.ts"
import { deleteSubject } from "../lib/teacher/delete-subject.ts"

const [path] = process.argv.slice(2)
const db = openDb(path)
const answer = deleteSubject(
  { db, now: () => Date.now() } as unknown as CallDeps, // real clock: a test child with no clock of its own
  "s1"
)
void answer.cleaned.then((done) => {
  process.stdout.write(`status ${answer.status} cleaned ${done}\n`)
  db.$client.close()
})
