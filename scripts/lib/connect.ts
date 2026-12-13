// Connecting a server install (spec FR-005; plan: ChatGPT connection;
// research: Server transfer). ChatGPT returns only to the browser's machine,
// so `chatgpt:connect` signs in on the learner's computer with the server's
// host ID and sends the session over SSH to `chatgpt-import` on the server,
// which saves it as the app's callback would. The computer keeps nothing:
// refresh tokens rotate, so only the server may hold and refresh them.

import { spawn } from "node:child_process"
import { createServer } from "node:http"

import { eq } from "drizzle-orm"

import {
  ChatGPTConnection,
  type AuthorizationResult,
} from "@/lib/chatgpt/connection"
import {
  CredentialStore,
  type CredentialRecord,
} from "@/lib/chatgpt/credentials"
import type { Fetch } from "@/lib/chatgpt/id-token"
import {
  callbackUri,
  CALLBACK_PATH,
  type Endpoints,
} from "@/lib/chatgpt/provider"
import type { Remote, ServerInfo } from "@/lib/chatgpt/transfer"
import { openDb } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { chatgptConnection, chatgptRegistration } from "@/lib/db/schema"

// ---------------------------------------------------------------------------
// On the learner's computer (`scripts/chatgpt-connect.ts`)

/** Credentials held only in memory, so the computer never writes tokens. */
export class MemoryCredentialStore extends CredentialStore {
  private readonly records = new Map<string, CredentialRecord>()

  constructor() {
    super("(memory)")
  }

  override has(id: string): boolean {
    return this.records.has(id)
  }

  override read(id: string): CredentialRecord | null {
    return this.records.get(id) ?? null
  }

  override write(id: string, record: CredentialRecord): void {
    this.records.set(id, record)
  }

  override remove(id: string): void {
    this.records.delete(id)
  }

  clear(): void {
    this.records.clear()
  }
}

export type ConnectResult =
  /** The sign-in did not end connected with plan usage: nothing was sent. */
  | { sent: false; result: AuthorizationResult }
  /** The session was sent; `imported` is what the server made of it. */
  | { sent: true; imported: AuthorizationResult }

/**
 * Signs in on this computer for the server, then sends the session (research:
 * Server transfer). Reauthorizes the server's active registration unless
 * `switchAccount`. Only a session with plan usage is sent. `open` shows the
 * learner the URL; tests play the browser there.
 */
export async function connectServer(
  remote: Remote,
  open: (url: string) => void | Promise<void>,
  opts: {
    endpoints: Endpoints
    fetch?: Fetch
    switchAccount?: boolean
    timeoutMs?: number
  }
): Promise<ConnectResult> {
  const info = await remote.info()
  // A scratch database in memory: the attempt needs the connection's rows,
  // and nothing of it may stay on this computer.
  const db = openDb(":memory:")
  const store = new MemoryCredentialStore()
  try {
    migrate(db)
    const now = Date.now()
    db.update(chatgptConnection)
      .set({ hostId: info.hostId, updatedAt: now })
      .where(eq(chatgptConnection.id, 1))
      .run()
    if (info.active && !opts.switchAccount) {
      db.insert(chatgptRegistration)
        .values({ ...info.active, createdAt: now, updatedAt: now })
        .run()
      db.update(chatgptConnection)
        .set({ activeRegistrationId: info.active.id })
        .where(eq(chatgptConnection.id, 1))
        .run()
    }
    const conn = new ChatGPTConnection({
      db,
      store,
      endpoints: opts.endpoints,
      fetch: opts.fetch,
    })
    const result = await signInHere(conn, open, {
      switchAccount: opts.switchAccount,
      timeoutMs: opts.timeoutMs,
    })
    if (result.outcome !== "connected") return { sent: false, result }
    const record = store.read(result.registrationId)
    if (!record) throw new Error("The signed-in session is missing")
    const name =
      db
        .select({ name: chatgptRegistration.name })
        .from(chatgptRegistration)
        .where(eq(chatgptRegistration.id, result.registrationId))
        .get()?.name ?? null
    return { sent: true, imported: await remote.import({ record, name }) }
  } finally {
    store.clear()
    db.$client.close()
  }
}

/**
 * Signs the learner in on this computer: a loopback callback, as in the app,
 * then a second consent if the account has not enabled plan usage. `open`
 * shows the learner the URL; tests play the browser there.
 */
export async function signInHere(
  conn: ChatGPTConnection,
  open: (url: string) => void | Promise<void>,
  opts: { switchAccount?: boolean; timeoutMs?: number } = {}
): Promise<AuthorizationResult> {
  const active = opts.switchAccount ? null : conn.status().active
  let result = await authorizeOnce(conn, open, {
    registrationId: active?.id,
    timeoutMs: opts.timeoutMs,
  })
  if (result.outcome === "plan_usage_off")
    result = await authorizeOnce(conn, open, {
      registrationId: result.registrationId,
      enablePlanUsage: true,
      timeoutMs: opts.timeoutMs,
    })
  return result
}

async function authorizeOnce(
  conn: ChatGPTConnection,
  open: (url: string) => void | Promise<void>,
  opts: {
    registrationId?: string
    enablePlanUsage?: boolean
    timeoutMs?: number
  }
): Promise<AuthorizationResult> {
  let finish: (r: AuthorizationResult) => void
  let fail: (e: unknown) => void
  const done = new Promise<AuthorizationResult>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  // Rejected before it is awaited if the sign-in fails while `open` runs.
  done.catch(() => {})
  let attempt: string | null = null
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    if (
      url.pathname !== CALLBACK_PATH ||
      url.searchParams.get("state") !== attempt
    ) {
      res.writeHead(404).end()
      return
    }
    conn.completeAuthorization(url.searchParams).then(
      (r) => {
        res
          .writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
          .end("Plato: you can close this tab and return to the terminal.\n")
        finish(r)
      },
      (e) => {
        res.writeHead(500).end()
        fail(e)
      }
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const timer = setTimeout(
    () => fail(new Error("Timed out waiting for ChatGPT's sign-in")),
    opts.timeoutMs ?? 15 * 60 * 1000
  )
  try {
    const port = (server.address() as { port: number }).port
    const { url, state } = conn.beginAuthorization({
      redirectUri: callbackUri(port),
      registrationId: opts.registrationId,
      enablePlanUsage: opts.enablePlanUsage,
    })
    attempt = state
    await open(url)
    return await done
  } finally {
    clearTimeout(timer)
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}

// ---------------------------------------------------------------------------
// SSH

const CONTAINER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/

/** Runs a command with `input` on stdin; resolves its stdout. */
export type Run = (
  command: string,
  args: string[],
  input: string
) => Promise<string>

const spawnRun: Run = (command, args, input) =>
  new Promise((resolve, reject) => {
    // stderr stays on the terminal, for SSH's own prompts and errors.
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] })
    let out = ""
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d))
    child.on("error", reject)
    child.on("close", (code) =>
      code === 0
        ? resolve(out)
        : reject(new Error(`${command} exited with status ${code}`))
    )
    child.stdin.end(input)
  })

/**
 * The server's `chatgpt-import` in its container, over SSH. The command is
 * fixed and the container name checked, because SSH hands it to a shell.
 */
export function sshRemote(
  destination: string,
  opts: { container?: string; run?: Run } = {}
): Remote {
  const container = opts.container ?? "plato"
  if (!destination || destination.startsWith("-"))
    throw new Error(`Not an SSH destination: "${destination}"`)
  if (!CONTAINER.test(container))
    throw new Error(`Not a container name: "${container}"`)
  const run = opts.run ?? spawnRun
  const call = async (command: "info" | "import", input = "") => {
    const out = await run(
      "ssh",
      [
        "--",
        destination,
        `docker exec -i ${container} node scripts/chatgpt-import.mjs ${command}`,
      ],
      input
    )
    try {
      return JSON.parse(out) as unknown
    } catch {
      throw new Error(`The server's answer is not JSON: ${out.slice(0, 200)}`)
    }
  }
  return {
    info: async () => (await call("info")) as ServerInfo,
    import: async (t) =>
      (await call("import", JSON.stringify(t))) as AuthorizationResult,
  }
}
