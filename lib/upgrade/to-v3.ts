// What v3's start removes (v3 plan: Upgrade and switching over, The removal;
// decisions D115 to D119): the subjects from before v3, the two texts, and the
// ChatGPT account with its sign-in files. Nothing calls it before the
// switch-over. It does nothing when there is nothing left, so it runs at every
// start: a start killed partway finishes at the next one, and a backup made
// before v3 is treated the same when it is restored.

import { readdirSync, rmdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import { cleanAtStart } from "../db/clean.ts"
import { openDb } from "../db/client.ts"

/** Where a test may kill the removal (D118). */
export type RemovalStop =
  "rows deleted" | "rows gone" | "tidied" | "sign-in file gone" | "end"

export interface RemovalOptions {
  dbPath: string
  /** The folder of the ChatGPT sign-in files (`credentialsDir()`). */
  credentialsDir: string
  /** Tests only: called at each stop point. */
  stop?: (point: RemovalStop) => void
}

export interface RemovalReport {
  subjects: number
  signInFiles: number
}

// The names `CredentialStore` writes: a record, and the file of a write cut
// short. The folder can be one the learner chose, so nothing else goes.
const SIGN_IN_FILE =
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json(\.[\w-]+\.tmp)?$/

const codeOf = (error: unknown) =>
  (error as { code?: string } | null)?.code ?? "unknown"

/** The old subjects with all their rows, the two texts and the account, or none of it. */
function removeRows(o: RemovalOptions): number {
  const db = openDb(o.dbPath)
  try {
    return db.$client
      .transaction(() => {
        // Everything of a subject cascades from it. A chat has its session from
        // the moment its subject is saved (D41).
        const { changes } = db.$client
          .prepare(
            `DELETE FROM subject WHERE NOT EXISTS (
               SELECT 1 FROM lesson
               WHERE lesson.subject_id = subject.id
                 AND lesson.session_id IS NOT NULL)`
          )
          .run()
        db.$client.exec("DELETE FROM tutor_memory")
        db.$client.exec("DELETE FROM chatgpt_registration")
        o.stop?.("rows deleted")
        return changes
      })
      .immediate()
  } finally {
    db.$client.close()
  }
}

/** The sign-in files, and their folder when nothing else is in it. */
function removeSignIn(o: RemovalOptions): number {
  let names: string[]
  try {
    names = readdirSync(o.credentialsDir)
  } catch (error) {
    if (codeOf(error) === "ENOENT") return 0
    throw error
  }
  const files = names.filter((n) => SIGN_IN_FILE.test(n))
  for (const n of files) {
    rmSync(join(o.credentialsDir, n), { force: true })
    o.stop?.("sign-in file gone")
  }
  if (files.length === names.length)
    try {
      rmdirSync(o.credentialsDir)
    } catch {
      // A link, or a folder that cannot be changed: empty, it does no harm.
    }
  return files.length
}

/**
 * Removes what is from before v3. The sign-in files go last, once the rows are
 * gone: the copy made before the upgrade does not hold them, so until then
 * they are the only way back to v2.3 as it was.
 */
export function removeBeforeV3(o: RemovalOptions): RemovalReport {
  const subjects = removeRows(o)
  o.stop?.("rows gone")
  cleanAtStart(o.dbPath)
  o.stop?.("tidied")
  const signInFiles = removeSignIn(o)
  o.stop?.("end")
  return { subjects, signInFiles }
}

/** At the start, after the migrations: Plato does not start if it fails (D117). */
export function removeBeforeV3OrExit(o: RemovalOptions): void {
  try {
    const { subjects, signInFiles } = removeBeforeV3(o)
    if (subjects) console.log(`Removed ${subjects} subjects from before v3.`)
    if (signInFiles) console.log("Removed the ChatGPT sign-in.")
  } catch (error) {
    // The code only: a message could quote a row.
    console.error(
      `Removing what is from before v3 failed at start-up (${codeOf(error)}).`
    )
    process.exit(1)
  }
}
