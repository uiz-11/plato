// node scripts/chatgpt-import.mjs info|import   (on the server; T013)
//
// The server's end of `chatgpt:connect` (spec FR-005; research: Server
// transfer), run over SSH inside the container. `info` prints the host ID
// and active registration as JSON. `import` reads a session as JSON on stdin,
// saves it with the server's own host ID, and prints the outcome. It writes
// the database and credentials folder the running server uses, so the server
// must have started once to create them.
//
// `npm run build` bundles it into `.next/standalone/scripts/chatgpt-import.mjs`
// (scripts/prepare-standalone.ts), so the image runs it with plain `node`.

import { existsSync } from "node:fs"

import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore, credentialsDir } from "@/lib/chatgpt/credentials"
import { providerEndpoints, providerProblem } from "@/lib/chatgpt/provider"
import { importTransfer, serverInfo } from "@/lib/chatgpt/transfer"
import { dbPath, openDb } from "@/lib/db/client"

const NOT_STARTED =
  "Plato has not started on this server yet: start it once, then try again."

async function readStdin(): Promise<string> {
  let text = ""
  for await (const chunk of process.stdin) text += chunk
  return text
}

async function main(command: string | undefined): Promise<number> {
  if (command !== "info" && command !== "import") {
    console.error("usage: node scripts/chatgpt-import.mjs info|import")
    return 2
  }
  const problem = providerProblem()
  if (problem) {
    console.error(problem)
    return 2
  }
  // Never create a database: the server's start-up does that.
  if (!existsSync(dbPath())) {
    console.error(NOT_STARTED)
    return 1
  }
  const db = openDb(dbPath())
  try {
    const conn = new ChatGPTConnection({
      db,
      store: new CredentialStore(credentialsDir()),
      endpoints: providerEndpoints(),
    })
    const out =
      command === "info"
        ? serverInfo(conn)
        : await importTransfer(conn, JSON.parse(await readStdin()))
    console.log(JSON.stringify(out))
    return 0
  } finally {
    db.$client.close()
  }
}

main(process.argv[2]).then(
  (code) => process.exit(code),
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    // A database the server never started on has no connection tables.
    console.error(
      /no such table/.test(message)
        ? NOT_STARTED
        : `chatgpt-import failed: ${message}`
    )
    process.exit(1)
  }
)
