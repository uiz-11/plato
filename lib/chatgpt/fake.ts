// A fake ChatGPT provider for tests (tasks T003). It speaks the same protocol
// as OpenAI's endpoints — dynamic registration, PKCE, signed ID tokens,
// rotating refresh tokens, revocation, the model catalog and streamed
// Responses — and can be scripted to decline, refuse, rate-limit or break.
//
// Unit tests pass `fake.fetch` to `ChatGPTConnection`. Browser tests can serve
// it over HTTP with `serveFake` and point the app at it with
// `PLATO_CHATGPT_FAKE_URL`, which only takes effect with test hooks on
// (`provider.ts`), so a deployed server never reaches it.

import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto"
import { createServer, type Server } from "node:http"

import {
  endpointsAt,
  PLAN_USAGE_SCOPE,
  RESOURCE,
  SCOPES,
  type Endpoints,
} from "./provider"
import { UNSUPPORTED_FIELDS } from "./responses"

export interface FakeAccount {
  sub: string
  email: string | null
  name: string | null
  /** ChatGPT refuses plan usage for the account (403 not eligible). */
  notEligible?: boolean
  /** The plan is at its usage limit (429). */
  usageLimited?: boolean
}

/** What the learner does on ChatGPT's consent screen for the next attempt. */
export type Consent = "approve" | "deny" | "no_plan_usage"

/** One scripted Responses outcome. Unscripted requests answer "OK". */
export type FakeOutcome =
  | {
      text: string
      chunks?: number
      /** The usage the response reports; 10 in and 5 out when left out. */
      usage?: { input: number; output: number }
    }
  | { output: Record<string, unknown>[] }
  /** An admission failure before the stream, such as `{detail}` with 403. */
  | { status: number; body?: unknown }
  /** A structured error code before the stream, with its documented status. */
  | { error: string; param?: string }
  /** `response.failed` after streaming began, such as a usage limit. */
  | { streamError: string }
  | { incomplete: string }
  /** The connection drops after the first delta, without a terminal event. */
  | { interrupt: true }
  /** The stream stays open until the request is aborted. */
  | { hang: true }
  /** The scripted tutor of v2 (plan: Technical Context; D12). */
  | { tutor: TutorScript }

/**
 * One call of the scripted tutor: the `page` tool's arguments, streamed piece
 * by piece. Each piece waits `holdMs` first, and arrives in two chunks, the
 * second after the hold.
 */
export interface TutorScript {
  pieces?: unknown[]
  /** Wait before each piece, in ms. */
  holdMs?: number
  /** Wait after the last piece, before the call completes. */
  endHoldMs?: number
  /**
   * Further calls after `page`, in order, each its own output item; with these
   * and no `pieces`, no `page` call is sent (v2.4 D17).
   */
  lookups?: { name: string; arguments: unknown }[]
  /** A reasoning item with `encrypted_content` comes first. */
  reasoning?: boolean
  /** The usage the response reports; 10 in and 5 out when left out. */
  usage?: { input: number; output: number }
  taught?: string[]
  close?: boolean
  name?: string
  agreed?: string
  /** After this many pieces, send nothing more until the request is aborted. */
  silentAfter?: number
  /** Send the arguments only in `response.completed`, with no deltas. */
  noDeltas?: boolean
  /** Instead of the arguments built from the fields above, this text. */
  rawArguments?: string
  /** The name of the tool called; `page` unless it is another one's call (the work after a lesson). */
  tool?: string
  /** After this many pieces, fail with this code as `response.failed`. */
  failAfter?: { pieces: number; code: string }
}

const ERROR_STATUS: Record<string, number> = {
  subscription_sharing_usage_limit_exceeded: 429,
  subscription_sharing_user_not_eligible: 403,
  subscription_sharing_usage_unavailable: 503,
  subscription_sharing_user_unavailable: 503,
  subscription_sharing_invalid_user: 401,
  chatpass_v2_scope_not_authorized: 403,
  chatpass_v2_invalid_authorization_context: 403,
  subscription_sharing_unsupported_capability: 400,
  subscription_sharing_route_not_supported: 403,
}

interface Client {
  id: string
  sub: string
  planUsage: boolean
  /** The learner disconnected the app in ChatGPT settings. */
  revoked: boolean
}

interface Code {
  clientId: string
  sub: string
  redirectUri: string
  challenge: string
  nonce: string
  scopes: string[]
  used: boolean
}

interface RefreshToken {
  clientId: string
  sub: string
  scopes: string[]
  status: "active" | "rotated" | "revoked"
}

interface AccessToken {
  clientId: string
  sub: string
  scopes: string[]
  exp: number
}

export interface RecordedRequest {
  method: string
  path: string
  headers: Record<string, string>
  /** Parsed JSON or form body. */
  body: Record<string, unknown> | null
}

const rand = (n = 18) => randomBytes(n).toString("base64url")

export class FakeChatGPT {
  readonly endpoints: Endpoints
  readonly accounts = new Map<string, FakeAccount>()
  readonly clients = new Map<string, Client>()
  private readonly codes = new Map<string, Code>()
  private readonly refreshTokens = new Map<string, RefreshToken>()
  private readonly accessTokens = new Map<string, AccessToken>()
  private readonly key: KeyObject
  private readonly kid = rand(6)
  private readonly script: FakeOutcome[] = []

  /** Every request the fake received, oldest first. */
  readonly requests: RecordedRequest[] = []
  /** The query of the most recent authorize request. */
  lastAuthorize: URLSearchParams | null = null

  /** The account the learner picks on the next authorize, by `sub`. */
  selectedAccount: string
  /** The learner's choice on the next consent screen. */
  consent: Consent = "approve"
  /** Failures to answer the next token-endpoint requests with, in order. */
  readonly tokenFailures: { status: number; body?: unknown }[] = []
  /**
   * Awaited by the next token request after the endpoint has done its work
   * and before it answers, so a test can act while a rotation is in flight.
   */
  tokenGate: Promise<void> | null = null
  /** How many revocation requests fail with 503 before one succeeds. */
  revokeFailures = 0
  /** Access-token lifetime in seconds. */
  accessTokenSeconds = 3600
  /** Leave `scope` out of token responses, as RFC 6749 allows. */
  omitScope = false
  /** Send `earliest_refresh_at` this many seconds ahead, if set. */
  earliestRefreshSeconds: number | null = null
  models = [
    { slug: "gpt-fake-1", display_name: "Fake 1", visibility: "list" },
    { slug: "gpt-fake-hidden", display_name: "Hidden", visibility: "hide" },
    { slug: "gpt-fake-2", display_name: "Fake 2", visibility: "list" },
  ]

  constructor(
    readonly base = "https://chatgpt.fake.test",
    /** Milliseconds since the epoch; share it with the code under test. */
    readonly now: () => number = Date.now
  ) {
    this.endpoints = endpointsAt(base)
    this.key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
    const learner: FakeAccount = {
      sub: "user-learner",
      email: "learner@example.com",
      name: "Learner",
    }
    this.accounts.set(learner.sub, learner)
    this.selectedAccount = learner.sub
  }

  addAccount(account: FakeAccount): FakeAccount {
    this.accounts.set(account.sub, account)
    return account
  }

  /** Queues Responses outcomes, used in order. */
  respondWith(...outcomes: FakeOutcome[]): void {
    this.script.push(...outcomes)
  }

  /** The learner disconnects the app in ChatGPT settings: every token dies. */
  disconnectInChatGPT(clientId: string): void {
    const client = this.clients.get(clientId)
    if (client) client.revoked = true
  }

  /** Expires every access token, as if an hour passed. */
  expireAccessTokens(): void {
    for (const t of this.accessTokens.values()) t.exp = 0
  }

  /** Requests to one path, such as `/v1/responses`. */
  requestsTo(path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.path === path)
  }

  /** `fetch` for every endpoint under `base`. */
  readonly fetch: typeof fetch = async (input, init) => {
    const req = new Request(input, init)
    // The caller's own signal, not `req.signal`: Node links a Request's
    // signal to its source only weakly, so after garbage collection an abort
    // never reaches it and a hanging stream never ends.
    const signal =
      init?.signal ??
      (input instanceof Request ? input.signal : new AbortController().signal)
    const reason = () =>
      signal.reason ?? new DOMException("Aborted", "AbortError")
    if (signal.aborted) throw reason()
    // Like real fetch, an abort before the response arrives rejects, even
    // though the server may already have acted on the request.
    return new Promise<Response>((resolve, reject) => {
      const onAbort = () => reject(reason())
      signal.addEventListener("abort", onAbort, { once: true })
      this.handle(req, signal).then(
        (res) => {
          signal.removeEventListener("abort", onAbort)
          resolve(res)
        },
        (error: unknown) => {
          signal.removeEventListener("abort", onAbort)
          reject(error)
        }
      )
    })
  }

  /**
   * Plays the browser: opens an authorize URL, lets the learner act on the
   * consent screen, and returns the callback URL ChatGPT redirects to.
   */
  async authorize(url: string): Promise<string> {
    const res = await this.fetch(url, { redirect: "manual" })
    const location = res.headers.get("location")
    if (res.status !== 302 || !location)
      throw new Error(`Authorize failed: ${res.status} ${await res.text()}`)
    return location
  }

  // -------------------------------------------------------------------------

  async handle(
    req: Request,
    signal: AbortSignal = req.signal
  ): Promise<Response> {
    const url = new URL(req.url)
    const prefix = new URL(this.base).pathname.replace(/\/+$/, "")
    const path = url.pathname.slice(prefix.length) || "/"
    const body = await readBody(req)
    this.requests.push({
      method: req.method,
      path,
      headers: Object.fromEntries(req.headers),
      body,
    })
    const route = `${req.method} ${path}`
    switch (route) {
      case "GET /.well-known/openid-configuration":
        return json({
          issuer: this.endpoints.issuer,
          authorization_endpoint: this.endpoints.authorize,
          token_endpoint: this.endpoints.token,
          jwks_uri: this.endpoints.jwks,
          revocation_endpoint: `${this.base}/oauth/revoke`,
        })
      case "GET /.well-known/jwks.json":
        return json({
          keys: [
            {
              ...createPublicKey(this.key).export({ format: "jwk" }),
              kid: this.kid,
              alg: "RS256",
              use: "sig",
            },
          ],
        })
      case "GET /api/accounts/authorize":
        return this.authorizeEndpoint(url.searchParams)
      case "POST /api/accounts/oauth/token": {
        const res = this.tokenEndpoint(body ?? {})
        // One-shot: only the next token request waits on it.
        const gate = this.tokenGate
        this.tokenGate = null
        if (gate) await gate
        return res
      }
      case "POST /oauth/revoke":
        return this.revokeEndpoint(body ?? {})
      case "GET /v1/models":
        return this.withAccess(req, () => json({ models: this.models }))
      case "POST /v1/responses":
        return this.withAccess(req, (token) =>
          this.responsesEndpoint(body ?? {}, token, signal)
        )
      default:
        return json(
          { error: { code: "subscription_sharing_route_not_supported" } },
          403
        )
    }
  }

  private authorizeEndpoint(q: URLSearchParams): Response {
    this.lastAuthorize = q
    const bad = (msg: string) => new Response(msg, { status: 400 })
    const redirect = q.get("redirect_uri") ?? ""
    let cb: URL
    try {
      cb = new URL(redirect)
    } catch {
      return bad("redirect_uri")
    }
    if (cb.hostname !== "127.0.0.1" || cb.pathname !== "/auth/callback")
      return bad("redirect_uri")
    if (q.get("response_type") !== "code") return bad("response_type")
    if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge"))
      return bad("pkce")
    if (!q.get("state") || !q.get("nonce")) return bad("state")
    if (!q.get("ext_agent_host_id")?.startsWith("urn:uuid:"))
      return bad("ext_agent_host_id")
    if (q.get("resource") !== RESOURCE) return bad("resource")
    const scopes = (q.get("scope") ?? "").split(" ")
    if (!SCOPES.every((s) => scopes.includes(s))) return bad("scope")

    const back = (params: Record<string, string>) => {
      const u = new URL(redirect)
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
      return new Response(null, {
        status: 302,
        headers: { location: u.toString() },
      })
    }
    const state = q.get("state")!
    const clientId = q.get("client_id")
    const dynamic = clientId === "dynamic_agent_client"
    if (dynamic && q.get("agent_name_hint") !== "Plato")
      return bad("agent_name_hint")
    if (!dynamic && q.has("agent_name_hint"))
      return bad("agent_name_hint on reauthorization")

    let client: Client
    let newRegistration = false
    if (dynamic) {
      if (this.consent === "deny")
        return back({ error: "access_denied", state })
      client = {
        id: `oaiapp_${rand(12)}`,
        sub: this.selectedAccount,
        planUsage: this.consent === "approve",
        revoked: false,
      }
      this.clients.set(client.id, client)
      newRegistration = true
    } else {
      const known = clientId ? this.clients.get(clientId) : undefined
      if (!known) return bad("client_id")
      client = known
      if (q.get("prompt") === "consent") {
        if (this.consent === "deny")
          return back({ error: "access_denied", state })
        client.planUsage = this.consent === "approve"
      }
      client.revoked = false
    }
    const granted = SCOPES.filter(
      (s) => s !== PLAN_USAGE_SCOPE || client.planUsage
    )
    const code = rand()
    this.codes.set(code, {
      clientId: client.id,
      sub: client.sub,
      redirectUri: redirect,
      challenge: q.get("code_challenge")!,
      nonce: q.get("nonce")!,
      scopes: granted,
      used: false,
    })
    return back({
      code,
      state,
      scope: granted.join(" "),
      ...(newRegistration ? { client_id: client.id } : {}),
    })
  }

  private tokenEndpoint(form: Record<string, unknown>): Response {
    const failure = this.tokenFailures.shift()
    if (failure)
      return json(failure.body ?? { error: "server_error" }, failure.status)
    const err = (error: string, status = 400) =>
      json({ error, error_description: error }, status)
    if (form.resource !== RESOURCE) return err("invalid_target")
    const clientId = String(form.client_id ?? "")
    const client = this.clients.get(clientId)
    if (!client) return err("invalid_client", 401)

    if (form.grant_type === "authorization_code") {
      const code = this.codes.get(String(form.code ?? ""))
      if (!code || code.used || code.clientId !== clientId)
        return err("invalid_grant")
      code.used = true
      if (form.redirect_uri !== code.redirectUri) return err("invalid_grant")
      const challenge = createHash("sha256")
        .update(String(form.code_verifier ?? ""))
        .digest("base64url")
      if (challenge !== code.challenge) return err("invalid_grant")
      return json(this.issue(client, code.scopes, code.nonce))
    }
    if (form.grant_type === "refresh_token") {
      if ("scope" in form) return err("invalid_scope")
      const rt = this.refreshTokens.get(String(form.refresh_token ?? ""))
      if (!rt || rt.clientId !== clientId) return err("invalid_grant")
      if (rt.status === "rotated") return err("refresh_token_reused")
      if (rt.status === "revoked" || client.revoked) return err("invalid_grant")
      rt.status = "rotated"
      return json(this.issue(client, rt.scopes, null))
    }
    return err("unsupported_grant_type")
  }

  private issue(client: Client, scopes: string[], nonce: string | null) {
    const access = `fake-at-${rand()}`
    const refresh = `fake-rt-${rand()}`
    const nowS = Math.floor(this.now() / 1000)
    this.accessTokens.set(access, {
      clientId: client.id,
      sub: client.sub,
      scopes,
      exp: this.now() + this.accessTokenSeconds * 1000,
    })
    this.refreshTokens.set(refresh, {
      clientId: client.id,
      sub: client.sub,
      scopes,
      status: "active",
    })
    const account = this.accounts.get(client.sub)
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: this.accessTokenSeconds,
      ...(this.omitScope ? {} : { scope: scopes.join(" ") }),
      ...(this.earliestRefreshSeconds !== null
        ? { earliest_refresh_at: nowS + this.earliestRefreshSeconds }
        : {}),
      ...(nonce !== null
        ? {
            id_token: this.idToken({
              iss: this.endpoints.issuer,
              sub: client.sub,
              aud: [client.id],
              nonce,
              email: account?.email ?? undefined,
              email_verified: true,
              name: account?.name ?? undefined,
              iat: nowS,
              exp: nowS + 3600,
              sid: `sid_${rand(8)}`,
            }),
          }
        : {}),
    }
  }

  /** Signs claims with the fake's key, as an RS256 JWT. */
  idToken(claims: Record<string, unknown>, kid = this.kid): string {
    const enc = (v: unknown) =>
      Buffer.from(JSON.stringify(v)).toString("base64url")
    const head = `${enc({ alg: "RS256", kid, typ: "JWT" })}.${enc(claims)}`
    return `${head}.${sign("RSA-SHA256", Buffer.from(head), this.key).toString("base64url")}`
  }

  private revokeEndpoint(form: Record<string, unknown>): Response {
    if (this.revokeFailures > 0) {
      this.revokeFailures--
      return new Response("unavailable", { status: 503 })
    }
    const rt = this.refreshTokens.get(String(form.token ?? ""))
    if (rt && rt.clientId === form.client_id) {
      rt.status = "revoked"
      for (const [k, at] of this.accessTokens)
        if (at.clientId === rt.clientId) this.accessTokens.delete(k)
    }
    return new Response(null, { status: 200 })
  }

  private withAccess(
    req: Request,
    fn: (t: AccessToken) => Response | Promise<Response>
  ) {
    const auth = req.headers.get("authorization") ?? ""
    const token = this.accessTokens.get(auth.replace(/^Bearer /, ""))
    if (!token || token.exp <= this.now())
      return json({ detail: "Unauthorized" }, 401)
    if (this.clients.get(token.clientId)?.revoked)
      return json(
        {
          error: {
            code: "subscription_sharing_invalid_user",
            message: "invalid user",
          },
        },
        401
      )
    return fn(token)
  }

  private responsesEndpoint(
    body: Record<string, unknown>,
    token: AccessToken,
    signal: AbortSignal
  ): Response {
    const error = (code: string, param?: string) =>
      json(
        { error: { code, param: param ?? null, message: code } },
        ERROR_STATUS[code] ?? 400,
        {
          "openai-request-id": `req_${rand(8)}`,
        }
      )
    if (!token.scopes.includes(PLAN_USAGE_SCOPE))
      return error("chatpass_v2_scope_not_authorized")
    if (body.store !== false || body.stream !== true)
      return error(
        "subscription_sharing_unsupported_capability",
        body.store !== false ? "store" : "stream"
      )
    for (const f of UNSUPPORTED_FIELDS)
      if (f in body)
        return error("subscription_sharing_unsupported_capability", f)
    const input = Array.isArray(body.input) ? body.input : []
    if (input.some((i) => (i as Record<string, unknown>)?.role === "system"))
      return error("subscription_sharing_unsupported_capability", "input")
    if (
      !this.models.some((m) => m.slug === body.model && m.visibility === "list")
    )
      return error("subscription_sharing_unsupported_capability", "model")
    const account = this.accounts.get(token.sub)
    if (account?.notEligible)
      return error("subscription_sharing_user_not_eligible")
    if (account?.usageLimited)
      return error("subscription_sharing_usage_limit_exceeded")

    const outcome = this.script.shift() ?? { text: "OK" }
    if ("status" in outcome)
      return json(
        outcome.body ?? { detail: "Admission refused" },
        outcome.status
      )
    if ("error" in outcome) return error(outcome.error, outcome.param)
    if ("tutor" in outcome)
      return this.tutorStream(outcome.tutor, String(body.model), signal)
    return this.stream(outcome, String(body.model), signal)
  }

  private tutorStream(
    script: TutorScript,
    model: string,
    signal: AbortSignal
  ): Response {
    const id = `resp_${rand(8)}`
    const base = { id, object: "response", model, status: "in_progress" }
    const callId = `call_${rand(6)}`
    const pieces = script.pieces ?? []
    const tail = JSON.stringify({
      ...(script.taught ? { taught: script.taught } : {}),
      ...(script.agreed ? { agreed: script.agreed } : {}),
      ...(script.name ? { name: script.name } : {}),
      ...(script.close !== undefined ? { close: script.close } : {}),
    }).slice(1, -1)
    const full =
      script.rawArguments ??
      `{"pieces":[${pieces.map((p) => JSON.stringify(p)).join(",")}]${tail ? "," + tail : ""}}`
    const item = (args: string) => ({
      type: "function_call",
      name: script.tool ?? "page",
      call_id: callId,
      arguments: args,
      status: "completed",
    })
    const reasoning = script.reasoning
      ? {
          type: "reasoning",
          id: `rs_${rand(6)}`,
          encrypted_content: `enc_${rand(12)}`,
          summary: [],
        }
      : null
    const paged = !script.lookups || script.pieces !== undefined
    const pageIndex = reasoning ? 1 : 0
    const lookups = (script.lookups ?? []).map((l, i) => ({
      index: pageIndex + (paged ? 1 : 0) + i,
      item: {
        type: "function_call",
        id: `fc_${rand(6)}`,
        name: l.name,
        call_id: `call_${rand(6)}`,
        arguments:
          typeof l.arguments === "string"
            ? l.arguments
            : JSON.stringify(l.arguments),
        status: "completed",
      },
    }))
    const encoder = new TextEncoder()
    const send = (c: ReadableStreamDefaultController<Uint8Array>, e: object) =>
      c.enqueue(
        encoder.encode(
          `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`
        )
      )
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (ms <= 0 || signal.aborted) return resolve()
        const t = setTimeout(resolve, ms)
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(t)
            resolve()
          },
          { once: true }
        )
      })
    const stream = new ReadableStream<Uint8Array>({
      start: async (c) => {
        const fail = (e: unknown) => {
          try {
            c.error(e)
          } catch {
            // Already closed.
          }
        }
        try {
          send(c, { type: "response.created", response: base })
          send(c, { type: "response.metadata", metadata: {} })
          if (reasoning)
            send(c, {
              type: "response.output_item.done",
              output_index: 0,
              item: reasoning,
            })
          if (paged)
            send(c, {
              type: "response.output_item.added",
              output_index: pageIndex,
              item: { ...item(""), status: "in_progress" },
            })
          const delta = (d: string) => {
            if (paged)
              send(c, {
                type: "response.function_call_arguments.delta",
                output_index: pageIndex,
                delta: d,
              })
          }
          const silent = (after: number) =>
            new Promise<void>((_, reject) => {
              const abort = () =>
                reject(
                  signal.reason ?? new DOMException("Aborted", "AbortError")
                )
              void after
              if (signal.aborted) abort()
              else signal.addEventListener("abort", abort, { once: true })
            })
          if (script.rawArguments === undefined && !script.noDeltas) {
            delta('{"pieces":[')
            for (const [i, p] of pieces.entries()) {
              if (script.silentAfter === i) await silent(i)
              if (script.failAfter?.pieces === i) {
                send(c, {
                  type: "response.failed",
                  response: {
                    ...base,
                    status: "failed",
                    error: {
                      code: script.failAfter.code,
                      message: script.failAfter.code,
                    },
                  },
                })
                c.close()
                return
              }
              await wait(script.holdMs ?? 0)
              if (signal.aborted) throw signal.reason
              const text = (i ? "," : "") + JSON.stringify(p)
              const cut = Math.ceil(text.length / 2)
              delta(text.slice(0, cut))
              await wait(script.holdMs ?? 0)
              if (signal.aborted) throw signal.reason
              delta(text.slice(cut))
            }
            if (script.silentAfter === pieces.length)
              await silent(pieces.length)
            await wait(script.endHoldMs ?? 0)
            delta(`]${tail ? "," + tail : ""}}`)
          } else if (script.rawArguments !== undefined) {
            delta(script.rawArguments)
          }
          if (paged)
            send(c, {
              type: "response.output_item.done",
              output_index: pageIndex,
              item: item(full),
            })
          for (const { index, item: call } of lookups) {
            send(c, {
              type: "response.output_item.added",
              output_index: index,
              item: { ...call, arguments: "", status: "in_progress" },
            })
            send(c, {
              type: "response.function_call_arguments.delta",
              output_index: index,
              delta: call.arguments,
            })
            send(c, {
              type: "response.output_item.done",
              output_index: index,
              item: call,
            })
          }
          send(
            c,
            this.completed(
              base,
              [
                ...(reasoning ? [reasoning] : []),
                ...(paged ? [item(full)] : []),
                ...lookups.map((l) => l.item),
              ],
              script.usage
            )
          )
          c.close()
        } catch (error) {
          fail(error)
        }
      },
    })
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })
  }

  private stream(
    outcome: Exclude<
      FakeOutcome,
      { status: number } | { error: string } | { tutor: TutorScript }
    >,
    model: string,
    signal: AbortSignal
  ): Response {
    const id = `resp_${rand(8)}`
    const base = { id, object: "response", model, status: "in_progress" }
    const events: Record<string, unknown>[] = [
      { type: "response.created", response: base },
      // Sent by the real service, though undocumented (research: Live probe).
      { type: "response.metadata", metadata: {} },
    ]
    let end: Record<string, unknown> | null = null
    let hang = false
    if ("text" in outcome) {
      const n = Math.max(1, outcome.chunks ?? 1)
      const size = Math.ceil(outcome.text.length / n) || 1
      for (let i = 0; i < outcome.text.length; i += size)
        events.push({
          type: "response.output_text.delta",
          delta: outcome.text.slice(i, i + size),
        })
      end = this.completed(base, [message(outcome.text)], outcome.usage)
    } else if ("output" in outcome) {
      end = this.completed(base, outcome.output)
    } else if ("streamError" in outcome) {
      events.push({ type: "response.output_text.delta", delta: "Partial" })
      end = {
        type: "response.failed",
        response: {
          ...base,
          status: "failed",
          error: { code: outcome.streamError, message: outcome.streamError },
        },
      }
    } else if ("incomplete" in outcome) {
      end = {
        type: "response.incomplete",
        response: {
          ...base,
          status: "incomplete",
          incomplete_details: { reason: outcome.incomplete },
        },
      }
    } else if ("interrupt" in outcome) {
      events.push({ type: "response.output_text.delta", delta: "Partial" })
    } else hang = true
    if (end) events.push(end)

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const e of events)
          controller.enqueue(
            encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
          )
        if (!hang) {
          if ("interrupt" in outcome)
            controller.error(new TypeError("terminated"))
          else controller.close()
          return
        }
        const abort = () =>
          controller.error(
            signal.reason ?? new DOMException("Aborted", "AbortError")
          )
        if (signal.aborted) abort()
        else signal.addEventListener("abort", abort, { once: true })
      },
    })
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })
  }

  private completed(
    base: Record<string, unknown>,
    output: Record<string, unknown>[],
    usage = { input: 10, output: 5 }
  ) {
    return {
      type: "response.completed",
      response: {
        ...base,
        status: "completed",
        output,
        usage: {
          input_tokens: usage.input,
          output_tokens: usage.output,
          total_tokens: usage.input + usage.output,
        },
      },
    }
  }
}

/** An assistant message with one `output_text` part. */
export function message(
  text: string,
  annotations: unknown[] = []
): Record<string, unknown> {
  return {
    type: "message",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text, annotations }],
  }
}

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  if (req.method === "GET" || req.method === "HEAD") return null
  const text = await req.text()
  if (!text) return null
  if (
    (req.headers.get("content-type") ?? "").includes(
      "application/x-www-form-urlencoded"
    )
  )
    return Object.fromEntries(new URLSearchParams(text))
  try {
    const v: unknown = JSON.parse(text)
    return typeof v === "object" && v !== null
      ? (v as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/**
 * Serves a fake over HTTP on 127.0.0.1, for browser tests that run the app
 * with `PLATO_CHATGPT_FAKE_URL` set to `url`.
 */
export async function serveFake(
  port = 0
): Promise<{ fake: FakeChatGPT; url: string; close: () => Promise<void> }> {
  let fake: FakeChatGPT | null = null
  const server: Server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = []
      for await (const c of incoming) chunks.push(c as Buffer)
      const controller = new AbortController()
      outgoing.on("close", () => controller.abort())
      const req = new Request(`http://127.0.0.1${incoming.url}`, {
        method: incoming.method,
        headers: incoming.headers as Record<string, string>,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        signal: controller.signal,
      })
      const res = await fake!.handle(req, controller.signal)
      outgoing.writeHead(res.status, Object.fromEntries(res.headers))
      if (res.body) {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          outgoing.write(value)
        }
      }
      outgoing.end()
    } catch {
      outgoing.destroy()
    }
  })
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r))
  const address = server.address()
  if (!address || typeof address === "string")
    throw new Error("No fake address")
  const url = `http://127.0.0.1:${address.port}`
  fake = new FakeChatGPT(url)
  return {
    fake,
    url,
    // `close` waits for every open connection, so they are cut first: a stream
    // a test left open must not hold the end of the test.
    close: () =>
      new Promise<void>((r, j) => {
        server.close((e) => (e ? j(e) : r()))
        server.closeAllConnections()
      }),
  }
}
