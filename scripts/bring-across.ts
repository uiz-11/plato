// node scripts/bring-across.ts <from> <to>   (v2 T013, D162 to D167)
//
// One time, with both Plato stopped: copies the subject learned on a test
// copy (`<from>`, its plato.db) into the learner's upgraded Plato (`<to>`).
// It refuses, writing nothing, unless both are at the same release and the
// learner's v2 tables and memory are empty. Then it backs `<to>` up and copies
// in one transaction, checked before it commits. To go back afterwards:
// `npm run db:restore -- <the backup it printed>`, then start Plato.

import { bringAcross, Refused } from "../lib/upgrade/bring-across.ts"

const args = process.argv.slice(2)
if (args.length !== 2 || args.some((a) => a.startsWith("-"))) {
  console.error(
    "usage: node scripts/bring-across.ts <from plato.db> <to plato.db>"
  )
  process.exit(2)
}

try {
  const { backup, rows } = bringAcross({ from: args[0], to: args[1] })
  console.log(`Backed up the learner's database to ${backup}`)
  for (const [table, n] of Object.entries(rows))
    console.log(`${table}: ${n} rows`)
  console.log(
    "Copied and checked: row counts, contents, foreign keys, integrity."
  )
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(
    error instanceof Refused
      ? `Refused, nothing written: ${message}`
      : `Failed, rolled back: ${message}`
  )
  process.exit(1)
}
