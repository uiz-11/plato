// npm run server -- <deploy [commit] | set <setting> | status> [--host <[user@]server>]
//
// Deploys Plato to the home server, changes a setting, or shows status
// (docs/v1.2/spec.md FR-001). Without --host it runs on the server itself;
// with it, over SSH with the operator's own login (FR-002). The server side
// is scripts/server/plato.sh.

import { readFileSync } from "node:fs"

import { parse, USAGE } from "./lib/server/args"
import { greenCommit } from "./lib/server/green"
import { askTimeZone, lineReader, localTimeZone } from "./lib/server/prompts"
import { runServer, type Answer } from "./lib/server/transport"

// Prompts go to stderr, as stdout carries the server's lines. New secrets
// are T010's.
const read = lineReader(process.stdin, process.stderr)
const answer: Answer = async (name) =>
  name === "time-zone"
    ? askTimeZone(read, localTimeZone(), (line) => console.error(line))
    : null

async function main(): Promise<number> {
  const opts = parse(process.argv.slice(2))
  if (!opts) {
    console.error(USAGE)
    return 2
  }
  let args = opts.args
  if (args[0] === "deploy") {
    // Only green commits deploy (FR-005), checked before the server is
    // contacted, so a refusal changes nothing there.
    const green = await greenCommit(args[1], { host: opts.host })
    if (!green.ok) {
      console.error(`Refused: ${green.reason}`)
      return 1
    }
    if (green.override)
      console.error(
        `PLATO_TEST_HOOKS=1: the CI check is off; deploying ${green.commit} as named.`
      )
    args = ["deploy", green.commit]
  }
  const script = readFileSync(
    new URL("./server/plato.sh", import.meta.url),
    "utf8"
  )
  const result = await runServer(script, args, {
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
