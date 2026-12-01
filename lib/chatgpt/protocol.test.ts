import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  CredentialStore,
  credentialsDir,
  type CredentialRecord,
} from "./credentials"
import { classify, redact } from "./errors"
import { FakeChatGPT } from "./fake"
import { clearJwksCache, IdTokenError, verifyIdToken } from "./id-token"
import { authorizeUrl, pkceChallenge } from "./oauth"
import {
  callbackUri,
  isCallbackUri,
  providerEndpoints,
  providerProblem,
} from "./provider"
import {
  cleanSourceUrl,
  createResponse,
  listModels,
  parseSse,
  requestBody,
} from "./responses"

// The protocol pieces on their own (tasks T003).

describe("ID-token validation", () => {
  const now = Date.parse("2026-11-30T12:00:00Z")
  const nowS = now / 1000
  let fake: FakeChatGPT
  beforeEach(() => {
    fake = new FakeChatGPT("https://chatgpt.fake.test", () => now)
    clearJwksCache()
  })
  const claims = (over: Record<string, unknown> = {}) => ({
    iss: fake.endpoints.issuer,
    sub: "user-1",
    aud: ["oaiapp_1"],
    nonce: "n-1",
    email: "a@example.com",
    email_verified: true,
    iat: nowS,
    exp: nowS + 3600,
    ...over,
  })
  const verify = (token: string) =>
    verifyIdToken(token, {
      issuer: fake.endpoints.issuer,
      audience: "oaiapp_1",
      nonce: "n-1",
      jwksUrl: fake.endpoints.jwks,
      fetch: fake.fetch,
      now,
    })

  it("accepts a valid token and reads its identity", async () => {
    await expect(verify(fake.idToken(claims({ name: "A" })))).resolves.toEqual({
      sub: "user-1",
      email: "a@example.com",
      emailVerified: true,
      name: "A",
      exp: nowS + 3600,
    })
    // A string audience and a missing email are fine.
    await expect(
      verify(fake.idToken(claims({ aud: "oaiapp_1", email: undefined })))
    ).resolves.toMatchObject({ email: null, emailVerified: false })
  })

  it.each([
    ["issuer", { iss: "https://evil.test" }, /issuer/],
    ["audience", { aud: ["oaiapp_2"] }, /another client/],
    ["expiry", { exp: nowS - 60 }, /expired/],
    ["issue time", { iat: nowS + 600 }, /future/],
    ["nonce", { nonce: "n-2" }, /nonce/],
    ["subject", { sub: " " }, /subject/],
    ["session", { sid: "" }, /session/],
  ])("rejects a wrong %s", async (_, over, message) => {
    await expect(verify(fake.idToken(claims(over)))).rejects.toThrow(message)
  })

  it("requires azp to be this client when there are several audiences", async () => {
    await expect(
      verify(fake.idToken(claims({ aud: ["other", "oaiapp_1"], azp: "other" })))
    ).rejects.toThrow(/another client/)
    await expect(
      verify(fake.idToken(claims({ aud: ["other", "oaiapp_1"] })))
    ).rejects.toThrow(/another client/)
    await expect(
      verify(
        fake.idToken(claims({ aud: ["other", "oaiapp_1"], azp: "oaiapp_1" }))
      )
    ).resolves.toMatchObject({ sub: "user-1" })
  })

  it("rejects a malformed published key without crashing", async () => {
    const token = fake.idToken(claims())
    const kid = JSON.parse(
      Buffer.from(token.split(".")[0], "base64url").toString()
    ).kid
    const badKeys: typeof fetch = async () =>
      Response.json({ keys: [{ kid, kty: "RSA", e: "AQAB" }] })
    await expect(
      verifyIdToken(token, {
        issuer: fake.endpoints.issuer,
        audience: "oaiapp_1",
        nonce: "n-1",
        jwksUrl: "https://keys.test/jwks.json",
        fetch: badKeys,
        now,
      })
    ).rejects.toThrow(IdTokenError)
  })

  it("rejects a tampered payload and an unknown key", async () => {
    const [h, , s] = fake.idToken(claims()).split(".")
    const forged = Buffer.from(
      JSON.stringify(claims({ sub: "admin" }))
    ).toString("base64url")
    await expect(verify(`${h}.${forged}.${s}`)).rejects.toThrow(/signature/)
    await expect(verify(fake.idToken(claims(), "other-kid"))).rejects.toThrow(
      /unknown/
    )
    await expect(verify("not.a-token")).rejects.toThrow(/malformed/)
  })

  it("treats an unknown key inside the refetch window as unavailable", async () => {
    await verify(fake.idToken(claims()))
    const error = await verify(fake.idToken(claims(), "rotated")).catch(
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(IdTokenError)
    expect((error as IdTokenError).unavailable).toBe(true)
  })

  it("caches keys and refetches at most once a minute for an unknown kid", async () => {
    await verify(fake.idToken(claims()))
    await verify(fake.idToken(claims()))
    await verify(fake.idToken(claims(), "rotated")).catch(() => {})
    expect(fake.requestsTo("/.well-known/jwks.json")).toHaveLength(1)
  })
})

describe("authorize URL", () => {
  const endpoints = new FakeChatGPT().endpoints
  const base = {
    endpoints,
    redirectUri: "http://127.0.0.1:1455/auth/callback",
    hostId: "urn:uuid:00000000-0000-4000-8000-000000000000",
    state: "s",
    nonce: "n",
    codeVerifier: "v".repeat(43),
  }

  it("sends hints only on reauthorization", () => {
    const first = new URL(
      authorizeUrl({ ...base, idTokenHint: "t", loginHint: "e" })
    ).searchParams
    expect(first.get("client_id")).toBe("dynamic_agent_client")
    expect(first.has("id_token_hint")).toBe(false)
    expect(first.has("login_hint")).toBe(false)
    const again = new URL(
      authorizeUrl({
        ...base,
        clientId: "oaiapp_1",
        idTokenHint: "t",
        loginHint: "e",
      })
    ).searchParams
    expect(Object.fromEntries(again)).toMatchObject({
      client_id: "oaiapp_1",
      id_token_hint: "t",
      login_hint: "e",
      code_challenge: pkceChallenge(base.codeVerifier),
    })
    expect(again.has("agent_name_hint")).toBe(false)
  })

  it("computes the S256 challenge of RFC 7636", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    )
  })

  it("accepts only loopback callbacks on /auth/callback", () => {
    expect(isCallbackUri("http://127.0.0.1:54321/auth/callback")).toBe(true)
    // Port 80 normalises to no port; it is still a loopback callback.
    expect(isCallbackUri(callbackUri(80))).toBe(true)
    for (const uri of [
      "http://localhost:1455/auth/callback",
      "http://127.0.0.1:1455/auth/callback?x=1",
      "http://127.0.0.1:1455/auth/callback/",
      "nonsense",
    ])
      expect(isCallbackUri(uri)).toBe(false)
  })
})

describe("server-sent events", () => {
  const streamOf = (...chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk))
        c.close()
      },
    })
  const all = async (s: ReadableStream<Uint8Array>) => {
    const out = []
    for await (const e of parseSse(s)) out.push(e)
    return out
  }

  it("parses events split across chunks, CRLF lines, comments and [DONE]", async () => {
    expect(
      await all(
        streamOf(
          ': keep-alive\n\nevent: response.created\r\ndata: {"type":"response.cre',
          'ated","n":1}\r\n\r\ndata: {"type":"x",\ndata: "n":2}\n\n',
          "data: [DONE]\n\n",
          'data: {"type":"tail"}'
        )
      )
    ).toEqual([
      { type: "response.created", n: 1 },
      { type: "x", n: 2 },
      { type: "tail" },
    ])
  })

  it("keeps a CRLF split across chunks as one line end", async () => {
    expect(
      await all(streamOf('data: {"type":"a",\r', '\ndata: "n":1}\r', "\n\r\n"))
    ).toEqual([{ type: "a", n: 1 }])
  })

  it("takes the type from the event name when the data has none", async () => {
    expect(await all(streamOf('event: ping\ndata: {"a":1}\n\n'))).toEqual([
      { type: "ping", a: 1 },
    ])
  })
})

describe("request body", () => {
  it("ignores unsupported fields left undefined", () => {
    expect(
      requestBody({ model: "m", input: [], temperature: undefined } as never)
    ).toMatchObject({ store: false, stream: true })
  })

  it("forces store false and stream true", () => {
    expect(requestBody({ model: "m", input: [] })).toEqual({
      model: "m",
      input: [],
      store: false,
      stream: true,
    })
  })
})

describe("stream lifetime", () => {
  /** A body that stays open after its events, recording a cancel. */
  function openBody(events: object[], abort?: AbortSignal) {
    const state = { cancelled: false }
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const e of events)
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`))
        abort?.addEventListener("abort", () =>
          c.error(new DOMException("Aborted", "AbortError"))
        )
      },
      cancel() {
        state.cancelled = true
      },
    })
    return { body, state }
  }

  it("fails a response.completed without its response", async () => {
    const { body } = openBody([{ type: "response.completed" }])
    await expect(
      createResponse(async () => new Response(body), "https://api.test", "t", {
        model: "m",
        input: [],
      })
    ).rejects.toMatchObject({ kind: "failed" })
  })

  // Issue #62: with hosted search, the plan's completion has no output.
  it("takes the output from finished items when the completion has none", async () => {
    const msg = (text: string) => ({
      type: "message",
      content: [{ type: "output_text", text }],
    })
    const { body } = openBody([
      {
        type: "response.output_item.done",
        output_index: 1,
        item: msg('{"a":1}'),
      },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { type: "web_search_call", status: "completed" },
      },
      { type: "response.completed", response: { id: "r", output: [] } },
    ])
    const done = await createResponse(
      async () => new Response(body),
      "https://api.test",
      "t",
      { model: "m", input: [] }
    )
    expect(done.output.map((o) => o.type)).toEqual([
      "web_search_call",
      "message",
    ])
    expect(done.outputText).toBe('{"a":1}')
  })

  it("prefers the completion's own output when it has one", async () => {
    const { body } = openBody([
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { type: "message", content: [] },
      },
      {
        type: "response.completed",
        response: {
          id: "r",
          output: [
            { type: "message", content: [{ type: "output_text", text: "x" }] },
          ],
        },
      },
    ])
    const done = await createResponse(
      async () => new Response(body),
      "https://api.test",
      "t",
      { model: "m", input: [] }
    )
    expect(done.outputText).toBe("x")
  })

  it("closes the connection after the terminal event", async () => {
    for (const end of [
      { type: "response.completed", response: { id: "r", output: [] } },
      { type: "response.failed", response: { error: { code: "x" } } },
    ]) {
      const { body, state } = openBody([end])
      await createResponse(
        async () => new Response(body),
        "https://api.test",
        "t",
        {
          model: "m",
          input: [],
        }
      ).catch(() => {})
      expect(state.cancelled).toBe(true)
    }
  })

  it("reports a model list stopped mid-body as aborted", async () => {
    const controller = new AbortController()
    const { body } = openBody([], controller.signal)
    const pending = listModels(
      async () => new Response(body),
      "https://api.test",
      "t",
      controller.signal
    )
    controller.abort()
    await expect(pending).rejects.toMatchObject({ kind: "aborted" })
  })
})

describe("credential writes", () => {
  it("leaves no temporary file when a write fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "plato-store-"))
    try {
      const store = new CredentialStore(dir)
      const bad = { refresh_token: BigInt(1) } as unknown as CredentialRecord
      expect(() =>
        store.write("4f1c2a8e-0b7d-4c3e-9a51-2d6f8e0b1c3a", bad)
      ).toThrow()
      expect(readdirSync(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("diagnostics", () => {
  it("redacts tokens", () => {
    // A dummy token, built at run time so secret scanners see no literal.
    const part = (v: unknown) =>
      Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString(
        "base64url"
      )
    const jwt = [part({ alg: "RS256" }), part({ sub: "1" }), part("sig")].join(
      "."
    )
    const text = redact(`Bearer abc.def ${jwt} refresh_token=fake-rt-123 ok`)
    expect(text).not.toMatch(/abc\.def|eyJ|fake-rt-123/)
    expect(text).toContain("ok")
  })

  it("classifies bare statuses", () => {
    expect(classify(401, null)).toBe("needs_reconnecting")
    expect(classify(403, null)).toBe("not_eligible")
    expect(classify(503, null)).toBe("temporary")
    expect(classify(null, null)).toBe("temporary")
    expect(classify(400, null)).toBe("unsupported")
  })

  it("strips OpenAI's utm_source from cited URLs", () => {
    expect(cleanSourceUrl("https://a.org/x?utm_source=openai&q=1")).toBe(
      "https://a.org/x?q=1"
    )
    expect(cleanSourceUrl("https://a.org/x?utm_source=news")).toBe(
      "https://a.org/x?utm_source=news"
    )
  })
})

describe("provider endpoints and test hooks", () => {
  const fake = "http://127.0.0.1:9999"
  it("uses the fake only with test hooks on and a loopback URL", () => {
    const openai = "https://auth.openai.com/api/accounts/oauth/token"
    expect(providerEndpoints({ PLATO_CHATGPT_FAKE_URL: fake }).token).toBe(
      openai
    )
    expect(providerProblem({ PLATO_CHATGPT_FAKE_URL: fake })).toMatch(
      /PLATO_TEST_HOOKS/
    )

    const hooks = { PLATO_TEST_HOOKS: "1", PLATO_CHATGPT_FAKE_URL: fake }
    expect(providerEndpoints(hooks).token).toBe(
      `${fake}/api/accounts/oauth/token`
    )
    expect(providerProblem(hooks)).toBeNull()

    // A URL off the machine is never used, even with test hooks on.
    const remote = { ...hooks, PLATO_CHATGPT_FAKE_URL: "https://evil.example" }
    expect(providerEndpoints(remote).token).toBe(openai)
    expect(providerProblem(remote)).toMatch(/127\.0\.0\.1/)

    expect(providerEndpoints({})).toMatchObject({
      issuer: "https://auth.openai.com",
      api: "https://api.openai.com/v1",
    })
  })
})

describe("credential store", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "plato-store-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const record: CredentialRecord = {
    issuer: "i",
    subject: "s",
    email: null,
    client_id: "oaiapp_1",
    ext_agent_host_id: "urn:uuid:x",
    id_token: null,
    access_token: "a",
    refresh_token: "r",
    token_type: "Bearer",
    expires_in: 3600,
    scopes: [],
    saved_at: "2026-11-30T12:00:00.000Z",
    earliest_refresh_at: null,
  }
  const id = "4f1c2a8e-0b7d-4c3e-9a51-2d6f8e0b1c3a"

  it("replaces records atomically and leaves no temporary files", () => {
    const store = new CredentialStore(join(dir, "c"))
    expect(store.read(id)).toBeNull()
    store.write(id, record)
    store.write(id, { ...record, refresh_token: "r2" })
    expect(store.read(id)!.refresh_token).toBe("r2")
    expect(readdirSync(join(dir, "c"))).toEqual([`${id}.json`])
    store.remove(id)
    expect(store.has(id)).toBe(false)
  })

  it("reads a transferred file that omits optional fields", () => {
    const store = new CredentialStore(join(dir, "c"))
    store.write(id, record)
    const path = join(dir, "c", `${id}.json`)
    const bare = JSON.parse(readFileSync(path, "utf8"))
    delete bare.earliest_refresh_at
    delete bare.id_token
    delete bare.email
    writeFileSync(path, JSON.stringify(bare))
    expect(store.read(id)).toMatchObject({
      earliest_refresh_at: null,
      id_token: null,
      email: null,
    })
  })

  it("refuses an ID that could leave the folder", () => {
    expect(() => new CredentialStore(dir).read("../plato")).toThrow(/Invalid/)
  })

  it("defaults beside the database and must be absolute in production", () => {
    expect(credentialsDir({ PLATO_DB_PATH: "/data/plato.db" })).toBe(
      "/data/credentials"
    )
    expect(() =>
      credentialsDir({ NODE_ENV: "production", PLATO_CREDENTIALS_DIR: "creds" })
    ).toThrow(/absolute/)
  })
})
