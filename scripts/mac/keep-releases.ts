// The releases that `mac:upgrade` must keep because a `before-v2-` copy names
// them (v2 D42, D168): one name a line, nothing when there are none. Plain
// node and type stripping, as bring-across.ts; no `@/` alias.
//
//   node scripts/mac/keep-releases.ts <data>/backups

import { releasesToKeep } from "../../lib/upgrade/courses.ts"

const dir = process.argv[2]
if (!dir) {
  console.error("usage: keep-releases.ts <backups folder>")
  process.exit(2)
}
for (const name of releasesToKeep(dir)) console.log(name)
