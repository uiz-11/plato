import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as callback } from "@/app/auth/callback/route"
import {
  ChatGPTConnection,
  ConnectionUnavailable,
} from "@/lib/chatgpt/connection"
import { CredentialStore } from "@/lib/chatgpt/credentials"
import { FakeChatGPT } from "@/lib/chatgpt/fake"
import { clearJwksCache } from "@/lib/chatgpt/id-token"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import { clearDiscoveryCache } from "@/lib/chatgpt/oauth"
import type { Db } from "@/lib/db/client"
import { chatgptRegistration } from "@/lib/db/schema"
import { lockGate, setupDal } from "@/test/dal"
import { otherCopy } from "@/test/other-copy"

import {
  checkEligibility,
  connectChatGPT,
  disconnectChatGPT,
  dismissChatGPTOffer,
  dismissPlanNotice,
  type ConnectResult,
} from "./settings"

// The connection's Server Actions and ChatGPT's callback against the fake
// provider (tasks T005; spec US1, FR-001–FR-005).

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => request.headers,
}))
const refresh = vi.hoisted(() => vi.fn())
vi.mock("next/cache", () => ({ refresh }))

const g = globalThis as { __platoChatgpt?: ChatGPTConnection }

let db: Db
let close: () => void
let dir: string
let fake: FakeChatGPT
let chatgpt: ChatGPTConnection

beforeEach(() => {
  ;({ db, close } = setupDal())
  dir = mkdtempSync(join(tmpdir(), "plato-creds-"))
  fake = new FakeChatGPT()
  chatgpt = g.__platoChatgpt = new ChatGPTConnection({
    db,
    store: new CredentialStore(dir),
    endpoints: fake.endpoints,
    fetch: fake.fetch,
    revoke: { sleep: async () => {} },
  })
  clearJwksCache()
  clearDiscoveryCache()
  at("localhost:3000")
})
afterEach(() => {
  delete g.__platoChatgpt
  close()
  rmSync(dir, { recursive: true, force: true })
})

/** The address the browser used for Plato. */
function at(host: string, extra: Record<string, string> = {}) {
  request.headers = new Headers({ host, ...extra })
}

/** Follows a connect result through ChatGPT and back to `/auth/callback`. */
async function viaChatGPT(result: ConnectResult): Promise<URL> {
  if (result.status !== "redirect") throw new Error(result.status)
  const back = new URL(await fake.authorize(result.url))
  const res = await callback(new NextRequest(back))
  expect(res.status).toBe(303)
  return new URL(res.headers.get("location")!)
}

async function connect(req: Parameters<typeof connectChatGPT>[0]) {
  return viaChatGPT(await connectChatGPT(req))
}

describe("connecting on the learner's computer", () => {
  it("returns to the address the learner used, connected, with the notice once", async () => {
    const result = await connectChatGPT({ kind: "new" })
    expect(result.status).toBe("redirect")
    const url = new URL((result as { url: string }).url)
    // ChatGPT returns to 127.0.0.1 on Plato's port, never localhost.
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:3000/auth/callback"
    )

    const back = await viaChatGPT(result)
    expect(back.toString()).toBe(
      "http://localhost:3000/settings/connections?chatgpt=connected"
    )
    expect(chatgpt.status()).toMatchObject({
      state: "connected",
      offerSeen: true,
      showPlanNotice: true,
      active: { email: "learner@example.com" },
    })

    await dismissPlanNotice()
    expect(chatgpt.status().showPlanNotice).toBe(false)
    // Reconnecting after a disconnect never shows the notice again (SC-001).
    await disconnectChatGPT()
    const saved = chatgpt.status().registrations[0].id
    await connect({ kind: "account", registrationId: saved })
    expect(chatgpt.status()).toMatchObject({
      state: "connected",
      showPlanNotice: false,
    })
  })

  it("leaves Plato not connected when consent is cancelled", async () => {
    fake.consent = "deny"
    const back = await connect({ kind: "new" })
    expect(back.searchParams.get("chatgpt")).toBe("declined")
    expect(chatgpt.status()).toMatchObject({
      state: "not_connected",
      registrations: [],
    })
  })

  it("shows plan usage off when declined, and grants it later (US1 scenario 2)", async () => {
    fake.consent = "no_plan_usage"
    const back = await connect({ kind: "new" })
    expect(back.searchParams.get("chatgpt")).toBe("plan_usage_off")
    expect(chatgpt.status()).toMatchObject({
      state: "plan_usage_off",
      showPlanNotice: false,
    })

    fake.consent = "approve"
    const allowed = await connectChatGPT({ kind: "allow" })
    expect(
      new URL((allowed as { url: string }).url).searchParams.get("prompt")
    ).toBe("consent")
    await viaChatGPT(allowed)
    expect(chatgpt.status()).toMatchObject({
      state: "connected",
      showPlanNotice: true,
    })
  })

  it("keeps the active account when a switch is cancelled or lacks plan usage", async () => {
    await connect({ kind: "new" })
    const first = chatgpt.activeRegistrationId()
    fake.addAccount({ sub: "user-work", email: "work@example.com", name: null })
    fake.selectedAccount = "user-work"

    fake.consent = "deny"
    expect((await connect({ kind: "new" })).searchParams.get("chatgpt")).toBe(
      "declined"
    )
    fake.consent = "no_plan_usage"
    expect((await connect({ kind: "new" })).searchParams.get("chatgpt")).toBe(
      "kept"
    )
    expect(chatgpt.activeRegistrationId()).toBe(first)

    // A saved account that grants plan usage switches without ChatGPT.
    fake.consent = "approve"
    const work = chatgpt.status().registrations.find((r) => !r.active)!
    await connect({ kind: "account", registrationId: work.id })
    expect(chatgpt.activeRegistrationId()).toBe(work.id)
    expect(
      await connectChatGPT({ kind: "account", registrationId: first! })
    ).toEqual({ status: "switched" })
    expect(chatgpt.activeRegistrationId()).toBe(first)
  })

  it("reconnects an account ChatGPT stopped accepting", async () => {
    await connect({ kind: "new" })
    fake.disconnectInChatGPT(
      db.select().from(chatgptRegistration).get()!.clientId
    )
    fake.expireAccessTokens()
    await expect(checkEligibility()).resolves.toBe("unavailable")
    expect(chatgpt.status().state).toBe("needs_reconnecting")

    const back = await connect({ kind: "reconnect" })
    expect(back.searchParams.get("chatgpt")).toBe("connected")
    expect(chatgpt.status().state).toBe("connected")
  })

  it("rejects a callback without a live attempt", async () => {
    const res = await callback(
      new NextRequest("http://127.0.0.1:3000/auth/callback?state=x&code=y")
    )
    const location = new URL(res.headers.get("location")!)
    expect(location.pathname + location.search).toBe(
      "/settings/connections?chatgpt=expired"
    )
    expect(chatgpt.status().registrations).toEqual([])
  })
})

describe("a server install", () => {
  it.each<[string, Record<string, string>]>([
    ["plato.example.com", {}],
    ["192.168.1.20:3000", {}],
    ["localhost:3000", { "x-forwarded-host": "plato.example.com" }],
  ])(
    "explains how to connect from the learner's computer (%s)",
    async (host, extra) => {
      at(host, extra)
      expect(await connectChatGPT({ kind: "new" })).toEqual({
        status: "server",
      })
      expect(fake.requestsTo("/api/accounts/authorize")).toHaveLength(0)
    }
  )
})

describe("the service at its private-network address (v1.6 T005)", () => {
  it.each<[string, Parameters<typeof connectChatGPT>[0]]>([
    ["new", { kind: "new" }],
    ["allow", { kind: "allow" }],
    ["reconnect", { kind: "reconnect" }],
  ])("starts no ChatGPT sign-in, called directly (%s)", async (_, req) => {
    // An account is there, as `allow` and `reconnect` need one.
    await connect({ kind: "new" })
    const before = fake.requestsTo("/api/accounts/authorize").length
    vi.stubEnv("PLATO_SERVICE", "1")
    try {
      at("127.0.0.1:3000", {
        "x-forwarded-host": "mac.tail1234.ts.net",
        "x-forwarded-proto": "https",
      })
      expect(await connectChatGPT(req)).toEqual({ status: "server" })
      expect(fake.requestsTo("/api/accounts/authorize")).toHaveLength(before)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe("eligibility", () => {
  it("checks a not-eligible account again", async () => {
    await connect({ kind: "new" })
    fake.accounts.get("user-learner")!.notEligible = true
    expect(await checkEligibility()).toBe("not_eligible")
    expect(chatgpt.status().state).toBe("not_eligible")

    fake.accounts.get("user-learner")!.notEligible = false
    expect(await checkEligibility()).toBe("eligible")
    expect(chatgpt.status().state).toBe("connected")
  })

  it.each([
    [
      "a refusal",
      new ProviderError("not_eligible", emptyDiagnostics({})),
      "not_eligible",
    ],
    [
      "a usage limit",
      new ProviderError("usage_limit", emptyDiagnostics({})),
      "usage_limit",
    ],
    [
      "the connection's own check",
      new ConnectionUnavailable("usage_limit"),
      "usage_limit",
    ],
  ])(
    "reads %s thrown by another bundled copy of the connection",
    async (_, error, result) => {
      await connect({ kind: "new" })
      vi.spyOn(chatgpt, "respond").mockRejectedValue(otherCopy(error))
      expect(await checkEligibility()).toBe(result)
    }
  )
})

describe("disconnect", () => {
  it("revokes, clears the tokens and keeps the saved account", async () => {
    await connect({ kind: "new" })
    expect(await disconnectChatGPT()).toEqual({ revoked: true })
    expect(fake.requestsTo("/oauth/revoke")).toHaveLength(1)
    const status = chatgpt.status()
    expect(status.state).toBe("not_connected")
    expect(status.registrations).toHaveLength(1)
  })

  it("says when ChatGPT did not confirm revocation", async () => {
    await connect({ kind: "new" })
    fake.revokeFailures = 99
    expect(await disconnectChatGPT()).toEqual({ revoked: false })
    expect(chatgpt.status().state).toBe("not_connected")
  })
})

describe("the first-visit offer", () => {
  it("is seen after Not now", async () => {
    expect(chatgpt.status().offerSeen).toBe(false)
    await dismissChatGPTOffer()
    expect(chatgpt.status().offerSeen).toBe(true)
  })
})

describe("the passcode gate", () => {
  it("refuses every connection action without the learner's cookie", async () => {
    lockGate()
    for (const action of [
      () => connectChatGPT({ kind: "new" }),
      checkEligibility,
      disconnectChatGPT,
      dismissChatGPTOffer,
      dismissPlanNotice,
    ])
      await expect(action()).rejects.toMatchObject({
        digest: expect.stringContaining("NEXT_REDIRECT"),
      })
  })
})
