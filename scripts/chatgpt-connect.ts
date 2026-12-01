// npm run chatgpt:connect -- <[user@]server> [--switch] [--container <name>]
//
// Connects Plato on a server to the learner's ChatGPT plan (spec FR-005;
// research: Server transfer). Run it on the learner's computer, from a Plato
// checkout: it signs in here with the server's host ID, then sends the
// session over SSH to the Plato container (default `plato`) and keeps no
// copy. `--switch` signs in to another account or workspace instead of
// reconnecting the server's active one.

import { providerEndpoints, providerProblem } from "@/lib/chatgpt/provider"

import { connectServer, sshRemote } from "./lib/connect"

const USAGE =
  "usage: npm run chatgpt:connect -- <[user@]server> [--switch] [--container <name>]"

function parse(args: string[]) {
  let server: string | undefined
  let container: string | undefined
  let switchAccount = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === "--switch") switchAccount = true
    else if (a === "--container" && args[i + 1]) container = args[++i]
    else if (!a.startsWith("-") && !server) server = a
    else return null
  }
  return server ? { server, container, switchAccount } : null
}

async function main(): Promise<number> {
  const opts = parse(process.argv.slice(2))
  if (!opts) {
    console.error(USAGE)
    return 2
  }
  const problem = providerProblem()
  if (problem) {
    console.error(problem)
    return 2
  }
  const remote = sshRemote(opts.server, { container: opts.container })
  console.log(
    "ChatGPT can't show usage or revoke access for a server separately. To remove access later, disconnect in Plato's Settings, then remove Plato in ChatGPT settings.\n"
  )
  const outcome = await connectServer(
    remote,
    (url) =>
      console.log(
        `Open this address on this computer to sign in with ChatGPT:\n\n${url}\n`
      ),
    { endpoints: providerEndpoints(), switchAccount: opts.switchAccount }
  )
  if (!outcome.sent) {
    const r = outcome.result
    console.error(
      r.outcome === "plan_usage_off"
        ? "Plan usage is still off, so nothing was sent. Run the command again and allow it."
        : r.outcome === "declined"
          ? "Sign-in was cancelled; nothing was sent."
          : r.outcome === "failed" && r.reason === "different_account"
            ? "That is not the account the server has; nothing was sent. Use --switch to add another account."
            : `Sign-in failed (${r.outcome === "failed" ? r.reason : r.outcome}); nothing was sent.`
    )
    return 1
  }
  const r = outcome.imported
  if (r.outcome === "connected") {
    console.log(
      `Connected Plato on ${opts.server} with plan usage. This computer kept no copy of the session.`
    )
    return 0
  }
  console.error(
    r.outcome === "failed" && r.reason === "different_account"
      ? "The server has this registration for another ChatGPT account; nothing changed. Use --switch to add another account."
      : `The server did not save the session (${r.outcome}).`
  )
  return 1
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(
      "chatgpt:connect failed:",
      error instanceof Error ? error.message : error
    )
    process.exit(1)
  }
)
