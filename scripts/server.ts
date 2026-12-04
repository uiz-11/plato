// npm run server -- <deploy [commit] | set <setting> | status> [--host <[user@]server>]
//
// Deploys Plato to the home server, changes a setting, or shows status
// (docs/v1.2/spec.md FR-001). Without --host it runs on the server itself;
// with it, over SSH with the operator's own login (FR-002). The server side
// is scripts/server/plato.sh.

import { readFileSync } from "node:fs"

import { parse, USAGE } from "./lib/server/args"
import { runServer, type Answer } from "./lib/server/transport"

// Later tasks answer secrets (T010) and the time zone (T007). The go-ahead
// tells the server this side is still connected (FR-010).
const answer: Answer = async (kind) => (kind === "go" ? "go" : null)

async function main(): Promise<number> {
  const opts = parse(process.argv.slice(2))
  if (!opts) {
    console.error(USAGE)
    return 2
  }
  const script = readFileSync(
    new URL("./server/plato.sh", import.meta.url),
    "utf8"
  )
  const result = await runServer(script, opts.args, {
    host: opts.host,
    answer,
  })
  if (!result.reached) {
    console.error(`Could not reach ${opts.host}; nothing changed.`)
    return 1
  }
  return result.code
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(
      "server failed:",
      error instanceof Error ? error.message : error
    )
    process.exit(1)
  }
)
