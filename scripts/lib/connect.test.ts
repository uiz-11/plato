import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"

import { connectionModel } from "@/lib/builder/model"
import { ChatGPTConnection } from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT, serveFake } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import { importTransfer, serverInfo, type Remote } from "@/lib/chatgpt/transfer"
import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { chatgptRegistration } from "@/lib/db/schema"

import {
  connectServer,
  MemoryCredentialStore,
  signInHere,
  sshRemote,
  type Run,
} from "./connect"

// Connecting a server install (tasks T013; spec FR-005; research: Server
// transfer): `chatgpt:connect` signs in on this computer with the server's
// host ID and sends the session over SSH to `chatgpt-import`, which runs here
// as its own process on the server's database and credentials folder.

let served: Awaited<ReturnType<typeof serveFake>>
let fake: FakeChatGPT
beforeAll(async () => {
  served = await serveFake()
  fake = served.fake
})
afterAll(() => served.close())

let dir: string
let db: Db
let server: ChatGPTConnection
let calls: string[][]

beforeEach(() => {
  clearJwksCache()
  clearDiscoveryCache()
  fake.consent = "approve"
  fake.requests.length = 0
  dir = mkdtempSync(join(tmpdir(), "plato-connect-"))
  // The server's database, as its start-up migrated it.
  db = openDb(join(dir, "plato.db"))
  migrate(db)
  server = new ChatGPTConnection({
    db,
    store: new CredentialStore(join(dir, "credentials")),
    endpoints: fake.endpoints,
  })
  calls = []
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** SSH and `docker exec`, played by running the import script here. */
const run: Run = (command, args, input) => {
  calls.push([command, ...args])
  const sub = args[2].split(" ").at(-1)!
  return new Promise((resolve, reject) => {
    const child = spawn(
      join("node_modules", ".bin", "tsx"),
      ["--conditions=react-server", "scripts/chatgpt-import.ts", sub],
      {
        env: {
          ...process.env,
          NODE_ENV: "production",
          PLATO_DB_PATH: join(dir, "plato.db"),
          PLATO_CREDENTIALS_DIR: join(dir, "credentials"),
          PLATO_TEST_HOOKS: "1",
          PLATO_CHATGPT_FAKE_URL: served.url,
        },
        stdio: ["pipe", "pipe", "pipe"],
      }
    )
    let out = ""
    let err = ""
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d))
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d))
    child.on("close", (code) =>
      code === 0 ? resolve(out) : reject(new Error(`exit ${code}: ${err}`))
    )
    child.stdin.end(input)
  })
}

const remote = () => sshRemote("me@plato.test", { run })

/** The learner's browser on this computer: ChatGPT, then the callback. */
const browser = (opened: string[]) => async (url: string) => {
  opened.push(url)
  const res = await fetch(await fake.authorize(url))
  expect(res.status).toBe(200)
}

const registrations = () => db.select().from(chatgptRegistration).all()

// Each test runs the import script as its own process, several times.
describe("signInHere", () => {
  it("signs in over a loopback callback, asking again for plan usage", async () => {
    // A fake of its own: the consent changes between the two sign-ins.
    const local = new FakeChatGPT("https://chatgpt.fake.test", () => Date.now())
    local.consent = "no_plan_usage"
    const store = new MemoryCredentialStore()
    const conn = new ChatGPTConnection({
      db,
      store,
      endpoints: local.endpoints,
      fetch: local.fetch,
    })
    const opened: string[] = []
    const result = await signInHere(conn, async (url) => {
      opened.push(url)
      const callback = await local.authorize(url)
      local.consent = "approve"
      // The browser follows ChatGPT's redirect to the loopback callback.
      const res = await fetch(callback)
      expect(res.status).toBe(200)
    })
    expect(result).toMatchObject({ outcome: "connected" })
    expect(opened).toHaveLength(2)
    expect(new URL(opened[1]).searchParams.get("prompt")).toBe("consent")
    expect(conn.status()).toMatchObject({
      state: "connected",
      active: { planUsage: true },
    })
    if (result.outcome === "connected")
      expect(store.has(result.registrationId)).toBe(true)
  })
})

describe("connectServer", { timeout: 30_000 }, () => {
  it("transfers a session the server then builds with and refreshes", async () => {
    const opened: string[] = []
    const outcome = await connectServer(remote(), browser(opened), {
      endpoints: fake.endpoints,
    })
    expect(outcome).toMatchObject({
      sent: true,
      imported: { outcome: "connected", firstPlanUsage: true },
    })
    // Over SSH, into the container.
    expect(calls.map((c) => c.slice(0, 3))).toEqual([
      ["ssh", "--", "me@plato.test"],
      ["ssh", "--", "me@plato.test"],
    ])
    expect(calls.map((c) => c[3])).toEqual([
      "docker exec -i plato node scripts/chatgpt-import.mjs info",
      "docker exec -i plato node scripts/chatgpt-import.mjs import",
    ])

    // Signed in here with the server's own host ID, which it keeps.
    const hostId = server.hostId()
    expect(new URL(opened[0]).searchParams.get("ext_agent_host_id")).toBe(
      hostId
    )
    const [reg] = registrations()
    const file = join(dir, "credentials", `${reg.id}.json`)
    const transferred = JSON.parse(readFileSync(file, "utf8"))
    expect(transferred.ext_agent_host_id).toBe(hostId)
    expect(server.status()).toMatchObject({
      state: "connected",
      active: { email: "learner@example.com", planUsage: true },
    })

    // A build's model request on the server, with the transferred session.
    server.assertUsable(reg.id)
    const model = connectionModel(server, reg.id, false)
    await model.respond("brief", { input: [] }, {})
    // The access token expires: only the server refreshes, rotating it.
    fake.expireAccessTokens()
    await model.respond("brief", { input: [] }, {})
    const refreshes = fake
      .requestsTo("/api/accounts/oauth/token")
      .filter((r) => r.body?.grant_type === "refresh_token")
    expect(refreshes).toHaveLength(1)
    expect(refreshes[0].body).toMatchObject({
      client_id: reg.clientId,
      refresh_token: transferred.refresh_token,
    })
    const after = JSON.parse(readFileSync(file, "utf8"))
    expect(after.refresh_token).not.toBe(transferred.refresh_token)
    expect(after.ext_agent_host_id).toBe(hostId)
  })

  it("reconnects the server's registration, or adds another with --switch", async () => {
    await connectServer(remote(), browser([]), { endpoints: fake.endpoints })
    const [first] = registrations()

    const opened: string[] = []
    await connectServer(remote(), browser(opened), {
      endpoints: fake.endpoints,
    })
    const again = new URL(opened[0]).searchParams
    expect(again.get("client_id")).toBe(first.clientId)
    expect(again.get("login_hint")).toBe("learner@example.com")
    expect(registrations()).toHaveLength(1)

    const switched: string[] = []
    await connectServer(remote(), browser(switched), {
      endpoints: fake.endpoints,
      switchAccount: true,
    })
    expect(new URL(switched[0]).searchParams.get("client_id")).toBe(
      "dynamic_agent_client"
    )
    expect(registrations()).toHaveLength(2)
  })

  it("keeps a session transferred while the server refreshed the old one", async () => {
    await connectServer(remote(), browser([]), { endpoints: fake.endpoints })
    const [reg] = registrations()
    const store = new CredentialStore(join(dir, "credentials"))
    let release!: () => void
    fake.tokenGate = new Promise((r) => (release = r))
    const pending = server.accessToken(reg.id, { force: true })
    const refreshing = () =>
      fake
        .requestsTo("/api/accounts/oauth/token")
        .some((r) => r.body?.grant_type === "refresh_token")
    while (!refreshing()) await new Promise((r) => setTimeout(r, 5))
    // `chatgpt-import`, from its own process, mid-refresh.
    const transferred = {
      ...store.read(reg.id)!,
      access_token: "transferred-at",
      refresh_token: "transferred-rt",
    }
    store.write(reg.id, transferred)
    release()
    expect(await pending).toBe("transferred-at")
    expect(store.read(reg.id)?.refresh_token).toBe("transferred-rt")
  })

  it("asks again for plan usage, and sends nothing without it", async () => {
    fake.consent = "no_plan_usage"
    const opened: string[] = []
    const outcome = await connectServer(remote(), browser(opened), {
      endpoints: fake.endpoints,
    })
    expect(opened).toHaveLength(2)
    expect(outcome).toMatchObject({
      sent: false,
      result: { outcome: "plan_usage_off" },
    })
    expect(calls).toHaveLength(1) // `info` only
    expect(registrations()).toEqual([])
    expect(readdirSync(dir)).not.toContain("credentials")
  })
})

describe("importTransfer", () => {
  /** A session signed in here for the server, sent in-process. */
  async function signedIn(): Promise<Parameters<typeof importTransfer>[1]> {
    let sent: unknown
    const direct: Remote = {
      info: async () => serverInfo(server),
      import: async (t) => {
        sent = t
        return { outcome: "declined" }
      },
    }
    await connectServer(direct, browser([]), { endpoints: fake.endpoints })
    return sent
  }

  it("refuses a session for another host, a malformed one, or another person", async () => {
    const t = (await signedIn()) as { record: Record<string, unknown> }
    await expect(
      importTransfer(server, {
        ...t,
        record: { ...t.record, ext_agent_host_id: "urn:uuid:other" },
      })
    ).rejects.toThrow(/another host/)
    await expect(importTransfer(server, { record: {} })).rejects.toThrow(
      /malformed/
    )
    await importTransfer(server, t)
    expect(
      await importTransfer(server, {
        ...t,
        record: { ...t.record, subject: "someone-else" },
      })
    ).toMatchObject({ outcome: "failed", reason: "different_account" })
  })
})

describe("sshRemote", () => {
  it("refuses an option as the destination, or an odd container name", () => {
    expect(() => sshRemote("-oProxyCommand=sh")).toThrow(/SSH destination/)
    expect(() => sshRemote("plato.test", { container: "x; rm -rf /" })).toThrow(
      /container name/
    )
  })
})
