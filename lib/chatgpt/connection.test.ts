import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import { chatgptConnection, chatgptRegistration } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import {
  ChatGPTConnection,
  ConnectionUnavailable,
  pauseReasonOf,
} from "./connection"
import { CredentialStore } from "./credentials"
import { ProviderError } from "./errors"
import { FakeChatGPT, message } from "./fake"
import { clearJwksCache } from "./id-token"
import { clearDiscoveryCache } from "./oauth"
import { callbackUri, MANAGE_USAGE_URL } from "./provider"

// Registration, the credential lifecycle and the Responses contract against
// the fake provider (tasks T003; spec FR-001–FR-006, FR-011–FR-012).

const REDIRECT = callbackUri(1455)

let t: ReturnType<typeof createTestDb>
let db: Db
let dir: string
let clock: number
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection

beforeEach(() => {
  t = createTestDb()
  db = t.db
  dir = mkdtempSync(join(tmpdir(), "plato-creds-"))
  clock = Date.parse("2026-11-30T12:00:00Z")
  fake = new FakeChatGPT("https://chatgpt.fake.test", () => clock)
  chatgpt = connection()
  clearJwksCache()
  clearDiscoveryCache()
})

afterEach(() => {
  t.close()
  rmSync(dir, { recursive: true, force: true })
})

function connection(fetchImpl: typeof fetch = fake.fetch): ChatGPTConnection {
  return new ChatGPTConnection({
    db,
    store: new CredentialStore(join(dir, "credentials")),
    endpoints: fake.endpoints,
    fetch: fetchImpl,
    now: () => clock,
    revoke: { sleep: async () => {} },
  })
}

/** Starts an attempt, lets the fake play the browser, and finishes it. */
async function signIn(
  opts: Parameters<ChatGPTConnection["beginAuthorization"]>[0] = {
    redirectUri: REDIRECT,
  }
) {
  const { url } = chatgpt.beginAuthorization(opts)
  const callback = new URL(await fake.authorize(url))
  return chatgpt.completeAuthorization(callback.searchParams)
}

async function connected(): Promise<string> {
  const r = await signIn()
  if (r.outcome !== "connected") throw new Error(r.outcome)
  return r.registrationId
}

const registration = (id: string) =>
  db
    .select()
    .from(chatgptRegistration)
    .all()
    .find((r) => r.id === id)!

describe("host ID", () => {
  it("is a urn:uuid created once, before the first sign-in", async () => {
    const id = chatgpt.hostId()
    expect(id).toMatch(/^urn:uuid:[0-9a-f-]{36}$/)
    expect(chatgpt.hostId()).toBe(id)
    await signIn()
    expect(fake.lastAuthorize!.get("ext_agent_host_id")).toBe(id)
  })
})

describe("first registration", () => {
  it("connects with plan usage, saves credentials and shows the notice once", async () => {
    const result = await signIn()
    expect(result).toMatchObject({
      outcome: "connected",
      activated: true,
      switched: false,
      firstPlanUsage: true,
    })
    const q = fake.lastAuthorize!
    expect(q.get("client_id")).toBe("dynamic_agent_client")
    expect(q.get("agent_name_hint")).toBe("Plato")
    expect(q.get("scope")).toBe(
      "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
    )
    expect(q.get("resource")).toBe("https://api.openai.com/v1")
    expect(q.get("code_challenge_method")).toBe("S256")
    expect(q.get("redirect_uri")).toBe("http://127.0.0.1:1455/auth/callback")
    expect(q.has("id_token_hint")).toBe(false)
    expect(q.has("prompt")).toBe(false)

    const status = chatgpt.status()
    expect(status).toMatchObject({
      state: "connected",
      showPlanNotice: true,
      active: {
        email: "learner@example.com",
        name: "Learner",
        planUsage: true,
      },
    })
    // The issued client ID is saved, never dynamic_agent_client.
    const id = status.active!.id
    expect(registration(id).clientId).toMatch(/^oaiapp_/)

    // Credentials live in an owner-only file, not the database.
    const file = join(dir, "credentials", `${id}.json`)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, "credentials")).mode & 0o777).toBe(0o700)
    const record = chatgpt.store.read(id)!
    expect(record).toMatchObject({
      client_id: registration(id).clientId,
      subject: "user-learner",
      ext_agent_host_id: chatgpt.hostId(),
      scopes: expect.arrayContaining(["chatgpt.tokens.use.direct"]),
    })
    expect(record.id_token).toBeTruthy()
    expect(
      JSON.stringify(db.select().from(chatgptRegistration).all())
    ).not.toContain(record.refresh_token)

    // A second plan-usage sign-in does not show the notice again (SC-001).
    db.update(chatgptConnection).set({ planNoticeDismissedAt: clock }).run()
    const again = await signIn({
      redirectUri: callbackUri(54321),
      registrationId: id,
    })
    expect(again).toMatchObject({ outcome: "connected", firstPlanUsage: false })
    expect(chatgpt.status().showPlanNotice).toBe(false)
  })

  it("reads an omitted token-response scope as the grant (RFC 6749)", async () => {
    fake.omitScope = true
    expect(await signIn()).toMatchObject({ outcome: "connected" })
    const id = chatgpt.activeRegistrationId()!
    expect(chatgpt.store.read(id)!.scopes).toContain(
      "chatgpt.tokens.use.direct"
    )
    // A declined plan-usage grant still shows through the callback's scope.
    fake.consent = "no_plan_usage"
    expect(await signIn()).toMatchObject({ outcome: "plan_usage_off" })
  })

  it("keeps plan usage off when no scope is reported anywhere", async () => {
    fake.omitScope = true
    const { url } = chatgpt.beginAuthorization({ redirectUri: REDIRECT })
    const cb = new URL(await fake.authorize(url)).searchParams
    cb.delete("scope")
    expect(await chatgpt.completeAuthorization(cb)).toMatchObject({
      outcome: "plan_usage_off",
      firstPlanUsage: false,
    })
  })

  it("removes the credential file when saving a new registration fails", async () => {
    db.$client.exec(
      "CREATE TEMP TRIGGER fail_insert BEFORE INSERT ON chatgpt_registration BEGIN SELECT RAISE(ABORT, 'boom'); END"
    )
    await expect(signIn()).rejects.toThrow(/boom/)
    expect(
      existsSync(join(dir, "credentials"))
        ? readdirSync(join(dir, "credentials"))
        : []
    ).toEqual([])
  })

  it("leaves Plato not connected when the learner cancels (edge case)", async () => {
    fake.consent = "deny"
    expect(await signIn()).toEqual({ outcome: "declined" })
    expect(chatgpt.status()).toMatchObject({
      state: "not_connected",
      registrations: [],
    })
    // No code exchange happened.
    expect(fake.requestsTo("/api/accounts/oauth/token")).toHaveLength(0)
  })

  it("shows Plan usage off when sign-in declines plan usage (US1 scenario 2)", async () => {
    fake.consent = "no_plan_usage"
    const result = await signIn()
    expect(result).toMatchObject({
      outcome: "plan_usage_off",
      activated: true,
      firstPlanUsage: false,
    })
    expect(chatgpt.status()).toMatchObject({
      state: "plan_usage_off",
      showPlanNotice: false,
    })
    const id = chatgpt.activeRegistrationId()!

    // Inference is refused before any request (FR-006).
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      reason: "plan_usage_off",
    })
    expect(fake.requestsTo("/v1/responses")).toHaveLength(0)

    // Granting it later asks for consent again with the saved client.
    fake.consent = "approve"
    const granted = await signIn({
      redirectUri: REDIRECT,
      registrationId: id,
      enablePlanUsage: true,
    })
    expect(granted).toMatchObject({
      outcome: "connected",
      registrationId: id,
      firstPlanUsage: true,
    })
    const q = fake.lastAuthorize!
    expect(q.get("prompt")).toBe("consent")
    expect(q.get("client_id")).toBe(registration(id).clientId)
    expect(q.has("agent_name_hint")).toBe(false)
    expect(q.get("id_token_hint")).toBeTruthy()
    expect(q.get("login_hint")).toBe("learner@example.com")
    expect(chatgpt.status().state).toBe("connected")
  })
})

describe("callback validation", () => {
  it("refuses unknown, reused and expired state", async () => {
    expect(
      await chatgpt.completeAuthorization({ state: "nope", code: "x" })
    ).toEqual({
      outcome: "invalid_state",
    })
    const { url, state } = chatgpt.beginAuthorization({ redirectUri: REDIRECT })
    expect(chatgpt.hasPendingState(state)).toBe(true)
    const cb = new URL(await fake.authorize(url)).searchParams
    expect((await chatgpt.completeAuthorization(cb)).outcome).toBe("connected")
    expect(await chatgpt.completeAuthorization(cb)).toEqual({
      outcome: "invalid_state",
    })

    const late = chatgpt.beginAuthorization({ redirectUri: REDIRECT })
    clock += 16 * 60 * 1000
    expect(chatgpt.hasPendingState(late.state)).toBe(false)
  })

  it("reports a JWKS outage as a provider error, not a bad token", async () => {
    const { url } = chatgpt.beginAuthorization({ redirectUri: REDIRECT })
    const cb = new URL(await fake.authorize(url)).searchParams
    const offline = connection(async (input, init) => {
      if (
        String(input instanceof Request ? input.url : input).endsWith(
          "/jwks.json"
        )
      )
        throw new TypeError("fetch failed")
      return fake.fetch(input, init)
    })
    expect(await offline.completeAuthorization(cb)).toEqual({
      outcome: "failed",
      reason: "provider_error",
    })
  })

  it("refuses a non-loopback callback", () => {
    for (const redirectUri of [
      "http://localhost:1455/auth/callback",
      "http://127.0.0.1:1455/callback",
      "https://127.0.0.1:1455/auth/callback",
    ])
      expect(() => chatgpt.beginAuthorization({ redirectUri })).toThrow(
        /127\.0\.0\.1/
      )
  })

  it("rejects a reauthorization callback with another client ID", async () => {
    const id = await connected()
    const { url } = chatgpt.beginAuthorization({
      redirectUri: REDIRECT,
      registrationId: id,
    })
    const cb = new URL(await fake.authorize(url)).searchParams
    cb.set("client_id", "oaiapp_someone_else")
    expect(await chatgpt.completeAuthorization(cb)).toEqual({
      outcome: "failed",
      reason: "client_mismatch",
    })
  })

  it("treats a new registration without an issued client ID as incomplete", async () => {
    const { url } = chatgpt.beginAuthorization({ redirectUri: REDIRECT })
    const cb = new URL(await fake.authorize(url)).searchParams
    cb.delete("client_id")
    expect(await chatgpt.completeAuthorization(cb)).toMatchObject({
      reason: "incomplete_registration",
    })
    expect(chatgpt.status().registrations).toEqual([])
  })

  it("rejects an ID token signed by another key or for another nonce", async () => {
    const other = new FakeChatGPT(fake.base, () => clock)
    // Same endpoints, but its JWKS has a different key: the signature fails.
    const { url } = chatgpt.beginAuthorization({ redirectUri: REDIRECT })
    const cb = new URL(await fake.authorize(url)).searchParams
    // Serve the token endpoint from `fake` and the JWKS from `other`.
    const mixed = connection((input, init) =>
      String(input instanceof Request ? input.url : input).endsWith(
        "/jwks.json"
      )
        ? other.fetch(input, init)
        : fake.fetch(input, init)
    )
    clearJwksCache()
    expect(await mixed.completeAuthorization(cb)).toMatchObject({
      outcome: "failed",
      reason: "invalid_id_token",
    })
  })
})

describe("switching accounts", () => {
  it("keeps the current account active until the new one grants plan usage (FR-004)", async () => {
    const first = await connected()
    fake.addAccount({
      sub: "user-other",
      email: "other@example.com",
      name: "Other",
    })
    fake.selectedAccount = "user-other"

    // Cancelling a switch keeps the active account (edge case).
    fake.consent = "deny"
    expect((await signIn()).outcome).toBe("declined")
    expect(chatgpt.activeRegistrationId()).toBe(first)

    // A new account without plan usage is saved but not made active.
    fake.consent = "no_plan_usage"
    const saved = await signIn()
    expect(saved).toMatchObject({
      outcome: "plan_usage_off",
      activated: false,
      switched: false,
    })
    expect(chatgpt.activeRegistrationId()).toBe(first)

    fake.consent = "approve"
    const switched = await signIn()
    expect(switched).toMatchObject({
      outcome: "connected",
      activated: true,
      switched: true,
    })
    expect(chatgpt.status().active!.email).toBe("other@example.com")
    expect(chatgpt.status().registrations).toHaveLength(3)

    // Back to the saved first account without a new sign-in.
    expect(chatgpt.activate(first)).toEqual({ switched: true })
    expect(chatgpt.activeRegistrationId()).toBe(first)
  })

  it("keeps two workspaces of one person apart", async () => {
    const a = await connected()
    const b = await connected()
    expect(a).not.toBe(b)
    expect(registration(a).subject).toBe(registration(b).subject)
    expect(registration(a).clientId).not.toBe(registration(b).clientId)
  })

  it("refuses a reauthorization that returns a different person", async () => {
    const id = await connected()
    const client = fake.clients.get(registration(id).clientId)!
    client.sub = "user-intruder"
    fake.addAccount({
      sub: "user-intruder",
      email: "x@example.com",
      name: null,
    })
    expect(
      await signIn({ redirectUri: REDIRECT, registrationId: id })
    ).toMatchObject({
      reason: "different_account",
    })
    expect(chatgpt.store.read(id)!.subject).toBe("user-learner")
  })

  it("stops in-flight inference when a sign-in switches accounts", async () => {
    const first = await connected()
    fake.respondWith({ hang: true })
    const pending = chatgpt.respond(first, { input: [] })
    await until(() => fake.requestsTo("/v1/responses").length === 1)
    expect(await signIn()).toMatchObject({ switched: true })
    await expect(pending).rejects.toMatchObject({ kind: "aborted" })
  })

  it("stops in-flight inference on a switch", async () => {
    const first = await connected()
    const second = await connected()
    chatgpt.activate(first)
    fake.respondWith({ hang: true })
    const pending = chatgpt.respond(first, { input: [] })
    await until(() => fake.requestsTo("/v1/responses").length === 1)
    chatgpt.activate(second)
    await expect(pending).rejects.toMatchObject({ kind: "aborted" })
    // A build of the first account now waits for the learner (FR-011).
    const refused = await chatgpt
      .respond(first, { input: [] })
      .catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ConnectionUnavailable)
    expect(pauseReasonOf(refused)).toBe("different_account")
  })
})

describe("tokens", () => {
  it("lets a refresh finish when a switch stops the request", async () => {
    const first = await connected()
    const second = await connected()
    chatgpt.activate(first)
    clock += 56 * 60 * 1000
    let release!: () => void
    fake.tokenGate = new Promise((r) => (release = r))
    const tokenCalls = fake.requestsTo("/api/accounts/oauth/token").length
    const pending = chatgpt.respond(first, { input: [] })
    await until(
      () => fake.requestsTo("/api/accounts/oauth/token").length > tokenCalls
    )
    // The server has rotated the refresh token; the switch lands now.
    chatgpt.activate(second)
    fake.tokenGate = null
    release()
    await expect(pending).rejects.toMatchObject({ kind: "aborted" })
    expect(fake.requestsTo("/v1/responses")).toHaveLength(0)

    // The rotated token was saved: switching back still works.
    chatgpt.activate(first)
    clock += 56 * 60 * 1000
    await expect(chatgpt.respond(first, { input: [] })).resolves.toMatchObject({
      outputText: "OK",
    })
    expect(registration(first).state).toBe("ready")
  })

  it("gives up on a stalled auth server and releases the account", async () => {
    const id = await connected()
    clock += 56 * 60 * 1000
    // Every auth request times out at once.
    const spy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException("t", "TimeoutError"))
      )
    try {
      await expect(chatgpt.accessToken(id)).rejects.toMatchObject({
        kind: "temporary",
      })
    } finally {
      spy.mockRestore()
    }
    expect(chatgpt.store.has(id)).toBe(true)
    // The lock was released: the next request goes through.
    await expect(chatgpt.accessToken(id)).resolves.toMatch(/^fake-at-/)
  })

  it("refreshes before giving up on a mid-stream invalid user", async () => {
    const id = await connected()
    fake.respondWith({ streamError: "subscription_sharing_invalid_user" })
    await expect(chatgpt.respond(id, { input: [] })).resolves.toMatchObject({
      outputText: "OK",
    })
    expect(chatgpt.store.has(id)).toBe(true)
    expect(chatgpt.status().state).toBe("connected")
  })

  it("does not let a stale token's failure undo a newer sign-in", async () => {
    const id = await connected()
    fake.respondWith(
      { error: "subscription_sharing_invalid_user" },
      { error: "subscription_sharing_invalid_user" }
    )
    let release!: () => void
    fake.tokenGate = new Promise((r) => (release = r))
    const tokens = () => fake.requestsTo("/api/accounts/oauth/token").length
    const before = tokens()
    // The first 401 starts a forced refresh, held at the server.
    const failing = chatgpt
      .respond(id, { model: "gpt-fake-1", input: [] })
      .catch((e: unknown) => e)
    await until(() => tokens() === before + 1)
    // Meanwhile the learner reconnects the same account.
    const { url } = chatgpt.beginAuthorization({
      redirectUri: REDIRECT,
      registrationId: id,
    })
    const cb = new URL(await fake.authorize(url)).searchParams
    const signingIn = chatgpt.completeAuthorization(cb)
    await until(() => tokens() === before + 2)
    await new Promise((r) => setTimeout(r, 20))
    release()
    expect(await signingIn).toMatchObject({ outcome: "connected" })
    expect(await failing).toMatchObject({ kind: "needs_reconnecting" })
    // The newer sign-in survives the old request's failure.
    expect(chatgpt.store.has(id)).toBe(true)
    expect(chatgpt.status().state).toBe("connected")
  })

  it("puts the previous credentials back when a reauthorization cannot be saved", async () => {
    const id = await connected()
    const before = chatgpt.store.read(id)
    db.$client.exec(
      "CREATE TEMP TRIGGER fail_update BEFORE UPDATE ON chatgpt_registration BEGIN SELECT RAISE(ABORT, 'boom'); END"
    )
    await expect(
      signIn({ redirectUri: REDIRECT, registrationId: id })
    ).rejects.toThrow(/boom/)
    expect(chatgpt.store.read(id)).toEqual(before)
  })

  it("lets concurrent 401s share one refresh", async () => {
    const id = await connected()
    fake.earliestRefreshSeconds = 60
    fake.respondWith(
      { error: "subscription_sharing_invalid_user" },
      { error: "subscription_sharing_invalid_user" }
    )
    const before = fake.requestsTo("/api/accounts/oauth/token").length
    const results = await Promise.all([
      chatgpt.respond(id, { model: "gpt-fake-1", input: [] }),
      chatgpt.respond(id, { model: "gpt-fake-1", input: [] }),
    ])
    expect(results.map((r) => r.outputText)).toEqual(["OK", "OK"])
    expect(fake.requestsTo("/api/accounts/oauth/token")).toHaveLength(
      before + 1
    )
  })

  it("treats a damaged credential file as none", async () => {
    const id = await connected()
    writeFileSync(join(dir, "credentials", `${id}.json`), "{")
    expect(chatgpt.store.has(id)).toBe(false)
    expect(chatgpt.status().state).toBe("not_connected")
    expect(() => chatgpt.activate(id)).toThrow(ConnectionUnavailable)
  })

  it("does not resend a rejected token when the server defers refresh", async () => {
    const id = await connected()
    const record = chatgpt.store.read(id)!
    chatgpt.store.write(id, {
      ...record,
      earliest_refresh_at: new Date(clock + 10 * 60 * 1000).toISOString(),
    })
    fake.respondWith({ error: "subscription_sharing_invalid_user" })
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      kind: "temporary",
    })
    expect(fake.requestsTo("/v1/responses")).toHaveLength(1)
    expect(chatgpt.store.has(id)).toBe(true)
    expect(chatgpt.status().state).toBe("connected")
  })

  it("treats an unreadable model catalog as temporary", async () => {
    const id = await connected()
    const broken = connection(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      return url.endsWith("/v1/models")
        ? new Response('{"models": [', { status: 200 })
        : fake.fetch(input, init)
    })
    await expect(broken.respond(id, { input: [] })).rejects.toMatchObject({
      kind: "temporary",
    })
    expect(chatgpt.status().state).toBe("connected")
  })

  it("refreshes near expiry, rotates the refresh token and keeps the ID token", async () => {
    const id = await connected()
    const before = chatgpt.store.read(id)!
    clock += 56 * 60 * 1000
    await chatgpt.respond(id, { input: [{ role: "user", content: "Hi" }] })
    const after = chatgpt.store.read(id)!
    expect(after.refresh_token).not.toBe(before.refresh_token)
    expect(after.access_token).not.toBe(before.access_token)
    expect(after.id_token).toBe(before.id_token)
    const refresh = fake.requestsTo("/api/accounts/oauth/token").at(-1)!.body!
    expect(refresh).toMatchObject({
      grant_type: "refresh_token",
      client_id: registration(id).clientId,
      resource: "https://api.openai.com/v1",
    })
    expect(refresh).not.toHaveProperty("scope")
  })

  it("serializes concurrent refreshes so a rotated token is never reused", async () => {
    const id = await connected()
    clock += 59 * 60 * 1000
    const tokens = await Promise.all(
      [1, 2, 3].map(() => chatgpt.accessToken(id))
    )
    expect(new Set(tokens).size).toBe(1)
    expect(fake.requestsTo("/api/accounts/oauth/token")).toHaveLength(2) // code + one refresh
    expect(registration(id).state).toBe("ready")
  })

  it("keeps credentials through a temporary refresh failure", async () => {
    const id = await connected()
    clock += 61 * 60 * 1000
    fake.tokenFailures.push({ status: 503 })
    const error = await chatgpt
      .respond(id, { input: [] })
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ kind: "temporary", retryable: true })
    expect(pauseReasonOf(error)).toBeNull()
    expect(chatgpt.store.has(id)).toBe(true)
    expect(chatgpt.status().state).toBe("connected")
    await expect(chatgpt.respond(id, { input: [] })).resolves.toMatchObject({
      outputText: "OK",
    })
  })

  it("needs reconnecting after a terminal refresh error, then reconnects the same account", async () => {
    const id = await connected()
    fake.disconnectInChatGPT(registration(id).clientId)
    clock += 61 * 60 * 1000
    const error = await chatgpt
      .respond(id, { input: [] })
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ kind: "needs_reconnecting" })
    expect(pauseReasonOf(error)).toBe("access_lost")
    expect(chatgpt.store.has(id)).toBe(false)
    expect(chatgpt.status().state).toBe("needs_reconnecting")

    const again = await signIn({ redirectUri: REDIRECT, registrationId: id })
    expect(again).toMatchObject({
      outcome: "connected",
      registrationId: id,
      switched: false,
    })
    expect(chatgpt.status().state).toBe("connected")
  })

  it("retries a 401 once after a forced refresh, then needs reconnecting", async () => {
    const id = await connected()
    fake.respondWith({ error: "subscription_sharing_invalid_user" })
    await expect(chatgpt.respond(id, { input: [] })).resolves.toMatchObject({
      outputText: "OK",
    })

    fake.respondWith(
      { error: "subscription_sharing_invalid_user" },
      { error: "subscription_sharing_invalid_user" }
    )
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      kind: "needs_reconnecting",
      diagnostics: { status: 401, code: "subscription_sharing_invalid_user" },
    })
    expect(chatgpt.status().state).toBe("needs_reconnecting")
  })

  it("treats a missing credential file as not connected (restore)", async () => {
    const id = await connected()
    chatgpt.store.remove(id)
    expect(chatgpt.status().state).toBe("not_connected")
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      reason: "not_connected",
    })
  })
})

describe("disconnect", () => {
  it("revokes, clears tokens and keeps the registration mapping (FR-004)", async () => {
    const id = await connected()
    const record = chatgpt.store.read(id)!
    fake.revokeFailures = 1 // one 503, then success after backoff
    expect(await chatgpt.disconnect()).toEqual({
      disconnected: true,
      revoked: true,
    })
    const revoke = fake.requestsTo("/oauth/revoke").at(-1)!.body
    expect(revoke).toEqual({
      token: record.refresh_token,
      token_type_hint: "refresh_token",
      client_id: record.client_id,
    })
    expect(chatgpt.store.has(id)).toBe(false)
    expect(chatgpt.status()).toMatchObject({
      state: "not_connected",
      active: null,
    })
    expect(registration(id).clientId).toBe(record.client_id)
    // The host ID survives for the next sign-in.
    expect(chatgpt.hostId()).toBe(record.ext_agent_host_id)

    // Reconnecting reuses the issued client, without an ID-token hint.
    const again = await signIn({ redirectUri: REDIRECT, registrationId: id })
    expect(again).toMatchObject({ outcome: "connected", registrationId: id })
    expect(fake.lastAuthorize!.has("id_token_hint")).toBe(false)
  })

  it("wins over a sign-in for the same account queued before it", async () => {
    const id = await connected()
    clock += 56 * 60 * 1000
    let release!: () => void
    fake.tokenGate = new Promise((r) => (release = r))
    // A refresh holds the account's lock.
    const refreshing = chatgpt.accessToken(id)
    await until(() => fake.requestsTo("/api/accounts/oauth/token").length === 2)
    // A reauthorization finishes and queues on the lock.
    const { url } = chatgpt.beginAuthorization({
      redirectUri: REDIRECT,
      registrationId: id,
    })
    const cb = new URL(await fake.authorize(url)).searchParams
    const signingIn = chatgpt.completeAuthorization(cb)
    await until(() => fake.requestsTo("/api/accounts/oauth/token").length === 3)
    await new Promise((r) => setTimeout(r, 20))
    // Then the learner disconnects.
    const disconnecting = chatgpt.disconnect()
    release()
    await refreshing
    await signingIn
    expect(await disconnecting).toEqual({ disconnected: true, revoked: true })
    expect(chatgpt.activeRegistrationId()).toBeNull()
    expect(chatgpt.store.has(id)).toBe(false)
    expect(chatgpt.status().state).toBe("not_connected")
  })

  it("has nothing to revoke when the tokens are already gone", async () => {
    const id = await connected()
    chatgpt.store.remove(id)
    expect(await chatgpt.disconnect()).toEqual({
      disconnected: true,
      revoked: true,
    })
    expect(fake.requestsTo("/oauth/revoke")).toHaveLength(0)
  })

  it("clears tokens and reports an unconfirmed revocation", async () => {
    const id = await connected()
    fake.revokeFailures = 10
    expect(await chatgpt.disconnect()).toEqual({
      disconnected: true,
      revoked: false,
    })
    expect(fake.requestsTo("/oauth/revoke")).toHaveLength(3)
    expect(chatgpt.store.has(id)).toBe(false)
  })

  it("stops in-flight inference", async () => {
    const id = await connected()
    fake.respondWith({ hang: true })
    const pending = chatgpt.respond(id, { input: [] })
    await until(() => fake.requestsTo("/v1/responses").length === 1)
    await chatgpt.disconnect()
    await expect(pending).rejects.toMatchObject({ kind: "aborted" })
  })
})

describe("Responses contract", () => {
  it("streams with store false, picks the first listed model and ignores unknown events", async () => {
    const id = await connected()
    fake.respondWith({ text: "Hello, world!", chunks: 4 })
    const deltas: string[] = []
    const result = await chatgpt.respond(
      id,
      {
        instructions: "Be brief.",
        input: [{ role: "user", content: "Say hello" }],
      },
      {
        onEvent: (e) =>
          e.type === "response.output_text.delta" &&
          deltas.push(String(e.delta)),
      }
    )
    expect(result).toMatchObject({
      outputText: "Hello, world!",
      model: "gpt-fake-1",
    })
    expect(deltas.join("")).toBe("Hello, world!")
    expect(result.requestId).toMatch(/^resp_/) // no header: the response ID
    const sent = fake.requestsTo("/v1/responses")[0]
    expect(sent.body).toMatchObject({
      store: false,
      stream: true,
      model: "gpt-fake-1",
    })
    expect(sent.headers.authorization).toMatch(/^Bearer fake-at-/)
  })

  it("rethrows an error from the caller's event callback unchanged", async () => {
    const id = await connected()
    const bug = new TypeError("builder bug")
    await expect(
      chatgpt.respond(
        id,
        { input: [] },
        {
          onEvent: () => {
            throw bug
          },
        }
      )
    ).rejects.toBe(bug)
  })

  it("lists displayable models in server order", async () => {
    const id = await connected()
    expect(await chatgpt.models(id)).toEqual([
      { slug: "gpt-fake-1", displayName: "Fake 1" },
      { slug: "gpt-fake-2", displayName: "Fake 2" },
    ])
  })

  it("refuses fields and tools the preview rejects before sending", async () => {
    const id = await connected()
    for (const req of [
      { input: [], temperature: 0.2 },
      { input: [], previous_response_id: "resp_1" },
      { input: [{ role: "system", content: "x" }] },
      { input: [], tools: [{ type: "code_interpreter" }] },
    ])
      await expect(chatgpt.respond(id, req as never)).rejects.toMatchObject({
        kind: "unsupported",
      })
    expect(fake.requestsTo("/v1/responses")).toHaveLength(0)
  })

  it("returns function calls and cleaned citations from the output", async () => {
    const id = await connected()
    const { citedUrls } = await import("./responses")
    fake.respondWith({
      output: [
        { type: "web_search_call", status: "completed" },
        message("See it.", [
          {
            type: "url_citation",
            url: "https://example.org/a?utm_source=openai",
            title: "A",
          },
        ]),
        {
          type: "function_call",
          name: "builder.read",
          arguments: "{}",
          call_id: "c1",
        },
      ],
    })
    const result = await chatgpt.respond(id, {
      input: [],
      tools: [{ type: "web_search" }],
      include: ["web_search_call.action.sources"],
    })
    expect(result.output.map((o) => o.type)).toEqual([
      "web_search_call",
      "message",
      "function_call",
    ])
    expect(citedUrls(result.output)).toEqual(["https://example.org/a"])
  })

  it.each([
    [
      "usage limit before the stream",
      { error: "subscription_sharing_usage_limit_exceeded" },
      "usage_limit",
      429,
    ],
    [
      "usage limit mid-stream",
      { streamError: "subscription_sharing_usage_limit_exceeded" },
      "usage_limit",
      200,
    ],
    [
      "not eligible",
      { error: "subscription_sharing_user_not_eligible" },
      "not_eligible",
      403,
    ],
    [
      "admission refused by policy",
      { status: 403, body: { detail: "Region not supported" } },
      "not_eligible",
      403,
    ],
    [
      "usage unavailable",
      { error: "subscription_sharing_usage_unavailable" },
      "temporary",
      503,
    ],
    [
      "user unavailable",
      { error: "subscription_sharing_user_unavailable" },
      "temporary",
      503,
    ],
    [
      "admission unavailable",
      { status: 503, body: { detail: "Unavailable" } },
      "temporary",
      503,
    ],
    [
      "scope not authorized",
      { error: "chatpass_v2_scope_not_authorized" },
      "plan_usage_off",
      403,
    ],
    [
      "invalid context",
      { error: "chatpass_v2_invalid_authorization_context" },
      "plan_usage_off",
      403,
    ],
    [
      "unsupported capability",
      { error: "subscription_sharing_unsupported_capability", param: "tools" },
      "unsupported",
      400,
    ],
    [
      "route not supported",
      { error: "subscription_sharing_route_not_supported" },
      "unsupported",
      403,
    ],
    ["incomplete", { incomplete: "max_output_tokens" }, "failed", 200],
    ["failed without a code", { streamError: "" }, "failed", 200],
    ["interrupted stream", { interrupt: true }, "interrupted", 200],
    // An unknown code is a failed step, never retried as temporary.
    ["unknown stream code", { streamError: "invalid_prompt" }, "failed", 200],
  ] as const)("classifies %s", async (_, outcome, kind, status) => {
    const id = await connected()
    fake.respondWith(outcome as never)
    const error = await chatgpt
      .respond(id, { input: [] })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as ProviderError).kind).toBe(kind)
    expect((error as ProviderError).diagnostics.status).toBe(status)
    // Diagnostics never carry a credential.
    const record = chatgpt.store.read(id)
    const text =
      JSON.stringify((error as ProviderError).diagnostics) + String(error)
    if (record) {
      expect(text).not.toContain(record.access_token)
      expect(text).not.toContain(record.refresh_token)
    }
  })

  it("keeps the request ID and error param in diagnostics", async () => {
    const id = await connected()
    fake.respondWith({
      error: "subscription_sharing_unsupported_capability",
      param: "tools",
    })
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      diagnostics: {
        shape: "error",
        code: "subscription_sharing_unsupported_capability",
        param: "tools",
        requestId: expect.stringMatching(/^req_/),
      },
    })
  })

  it("keeps a usage limit until Continue, across reconnects (FR-011, FR-012)", async () => {
    const id = await connected()
    fake.respondWith({
      streamError: "subscription_sharing_usage_limit_exceeded",
    })
    const error = await chatgpt
      .respond(id, { input: [] })
      .catch((e: unknown) => e)
    expect(pauseReasonOf(error)).toBe("usage_limit")
    expect(chatgpt.status().active!.usageLimited).toBe(true)

    // No further request goes out on the registration, even after reconnecting.
    await signIn({ redirectUri: REDIRECT, registrationId: id })
    const sent = fake.requestsTo("/v1/responses").length
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      reason: "usage_limit",
    })
    expect(fake.requestsTo("/v1/responses")).toHaveLength(sent)

    // Continue clears it; a limit that persists pauses again at once.
    chatgpt.clearUsageLimit(id)
    fake.accounts.get("user-learner")!.usageLimited = true
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      kind: "usage_limit",
    })
    expect(chatgpt.status().active!.usageLimited).toBe(true)
  })

  it("marks an ineligible account and recovers when Check again succeeds", async () => {
    const id = await connected()
    const account = fake.accounts.get("user-learner")!
    account.notEligible = true
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      kind: "not_eligible",
    })
    expect(chatgpt.status().state).toBe("not_eligible")
    // Not repeated automatically.
    await expect(chatgpt.respond(id, { input: [] })).rejects.toMatchObject({
      reason: "not_eligible",
    })
    account.notEligible = false
    await expect(
      chatgpt.respond(id, { input: [] }, { recheck: true })
    ).resolves.toBeTruthy()
    expect(chatgpt.status().state).toBe("connected")
  })

  it("turns plan usage off when ChatGPT no longer authorizes it", async () => {
    const id = await connected()
    fake.respondWith({ error: "chatpass_v2_scope_not_authorized" })
    const error = await chatgpt
      .respond(id, { input: [] })
      .catch((e: unknown) => e)
    expect(pauseReasonOf(error)).toBe("access_lost")
    expect(chatgpt.status().state).toBe("plan_usage_off")
  })
})

it("links Manage usage to ChatGPT usage settings", () => {
  expect(MANAGE_USAGE_URL).toBe("https://chatgpt.com/settings/usage")
})

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !cond(); i++)
    await new Promise((r) => setTimeout(r, 5))
  if (!cond()) throw new Error("Timed out")
}
