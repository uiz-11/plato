// The public-client OAuth protocol (research: Authorization): the authorize
// URL, the code exchange, refresh and revocation. Stateless; `connection.ts`
// owns registrations and credentials.

import { createHash, randomBytes } from "node:crypto"

import {
  emptyDiagnostics,
  isRecord,
  OAuthError,
  oauthErrorOf,
  oauthNetworkError,
  redact,
} from "./errors"
import type { Fetch } from "./id-token"
import {
  AGENT_NAME,
  DYNAMIC_CLIENT_ID,
  PLAN_USAGE_SCOPE,
  RESOURCE,
  SCOPES,
  type Endpoints,
} from "./provider"

/** A fresh base64url random value, for `state`, `nonce` and the PKCE verifier. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url")
}

/** The S256 challenge: base64url SHA-256 of the verifier, without padding. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url")
}

export interface AuthorizeParams {
  endpoints: Endpoints
  redirectUri: string
  hostId: string
  state: string
  nonce: string
  codeVerifier: string
  /** A saved registration's issued client ID; omitted for a first registration. */
  clientId?: string
  /** The retained ID token, for reauthorization only. */
  idTokenHint?: string
  /** The saved email, for reauthorization only. */
  loginHint?: string
  /**
   * The learner chose to enable plan usage after declining it: ask for
   * consent again with `prompt=consent` (plan: ChatGPT connection).
   */
  consent?: boolean
}

/**
 * The URL to open in the learner's browser. It may carry `id_token_hint`, so
 * never log it (research: Credential security).
 */
export function authorizeUrl(p: AuthorizeParams): string {
  const q = new URLSearchParams()
  q.set("client_id", p.clientId ?? DYNAMIC_CLIENT_ID)
  if (!p.clientId) q.set("agent_name_hint", AGENT_NAME)
  q.set("ext_agent_host_id", p.hostId)
  if (p.clientId && p.idTokenHint) q.set("id_token_hint", p.idTokenHint)
  if (p.clientId && p.loginHint) q.set("login_hint", p.loginHint)
  q.set("response_type", "code")
  q.set("redirect_uri", p.redirectUri)
  q.set("scope", SCOPES.join(" "))
  q.set("resource", RESOURCE)
  q.set("state", p.state)
  q.set("nonce", p.nonce)
  q.set("code_challenge_method", "S256")
  q.set("code_challenge", pkceChallenge(p.codeVerifier))
  if (p.consent) q.set("prompt", "consent")
  return `${p.endpoints.authorize}?${q}`
}

/** A token-endpoint success, as saved in the credential file. */
export interface TokenSet {
  accessToken: string
  refreshToken: string
  /** Absent on a refresh response; the retained one is kept. */
  idToken: string | null
  tokenType: string
  /** Seconds. */
  expiresIn: number
  scopes: string[]
  /** Milliseconds since the epoch, when the response arrived. */
  receivedAt: number
  /** Do not refresh before this, if the server said so. */
  earliestRefreshAt: number | null
}

export function grantsPlanUsage(scopes: readonly string[]): boolean {
  return scopes.includes(PLAN_USAGE_SCOPE)
}

function parseTokenSet(body: unknown, now: number): TokenSet {
  const bad = (what: string) =>
    new OAuthError(
      "refused",
      emptyDiagnostics({
        status: 200,
        shape: "other",
        message: `Token response has no ${what}`,
      })
    )
  if (!isRecord(body)) throw bad("body")
  if (typeof body.access_token !== "string" || !body.access_token)
    throw bad("access_token")
  if (typeof body.refresh_token !== "string" || !body.refresh_token)
    throw bad("refresh_token")
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600
  const earliest =
    typeof body.earliest_refresh_at === "number"
      ? // Seconds or milliseconds since the epoch; normalise to milliseconds.
        body.earliest_refresh_at < 1e12
        ? body.earliest_refresh_at * 1000
        : body.earliest_refresh_at
      : null
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    idToken:
      typeof body.id_token === "string" && body.id_token ? body.id_token : null,
    tokenType: typeof body.token_type === "string" ? body.token_type : "Bearer",
    expiresIn,
    scopes:
      typeof body.scope === "string"
        ? body.scope.split(/\s+/).filter(Boolean)
        : [],
    receivedAt: now,
    earliestRefreshAt: earliest,
  }
}

/**
 * Every request to the auth server gives up after this long. A refresh runs
 * under its registration's lock, so a stalled one would otherwise block every
 * later request, disconnect and sign-in for that account.
 */
export const AUTH_TIMEOUT_MS = 30_000

/** The caller's signal, if any, bounded by `AUTH_TIMEOUT_MS`. */
export function authSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(AUTH_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function postForm(
  fetchImpl: Fetch,
  url: string,
  form: Record<string, string>,
  signal?: AbortSignal
): Promise<Response> {
  try {
    return await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams(form).toString(),
      signal: authSignal(signal),
    })
  } catch (error) {
    throw oauthNetworkError(error)
  }
}

async function tokenRequest(
  fetchImpl: Fetch,
  endpoints: Endpoints,
  form: Record<string, string>,
  now: () => number,
  signal?: AbortSignal
): Promise<TokenSet> {
  const res = await postForm(fetchImpl, endpoints.token, form, signal)
  if (!res.ok) throw await oauthErrorOf(res)
  let body: unknown
  try {
    body = await res.json()
  } catch (error) {
    throw oauthNetworkError(error)
  }
  return parseTokenSet(body, now())
}

/** Exchanges an authorization code with the issued client ID and PKCE verifier. */
export function exchangeCode(
  fetchImpl: Fetch,
  endpoints: Endpoints,
  p: {
    clientId: string
    code: string
    codeVerifier: string
    redirectUri: string
  },
  now: () => number
): Promise<TokenSet> {
  return tokenRequest(
    fetchImpl,
    endpoints,
    {
      grant_type: "authorization_code",
      client_id: p.clientId,
      code: p.code,
      code_verifier: p.codeVerifier,
      redirect_uri: p.redirectUri,
      resource: RESOURCE,
    },
    now
  )
}

/**
 * Refreshes with the issued client ID and `resource`, omitting `scope` to keep
 * the grant. The response carries a replacement refresh token.
 */
export function refreshTokens(
  fetchImpl: Fetch,
  endpoints: Endpoints,
  p: { clientId: string; refreshToken: string },
  now: () => number,
  signal?: AbortSignal
): Promise<TokenSet> {
  return tokenRequest(
    fetchImpl,
    endpoints,
    {
      grant_type: "refresh_token",
      client_id: p.clientId,
      refresh_token: p.refreshToken,
      resource: RESOURCE,
    },
    now,
    signal
  )
}

/** The revocation endpoint from the discovery document, cached per issuer. */
const revocationCache = new Map<string, string>()

export function clearDiscoveryCache(): void {
  revocationCache.clear()
}

async function revocationEndpoint(
  fetchImpl: Fetch,
  endpoints: Endpoints
): Promise<string> {
  const cached = revocationCache.get(endpoints.discovery)
  if (cached) return cached
  let res: Response
  try {
    res = await fetchImpl(endpoints.discovery, {
      headers: { accept: "application/json" },
      signal: authSignal(),
    })
  } catch (error) {
    throw oauthNetworkError(error)
  }
  if (!res.ok) throw await oauthErrorOf(res)
  const body: unknown = await res.json().catch(() => null)
  if (!isRecord(body) || typeof body.revocation_endpoint !== "string")
    throw new OAuthError(
      "refused",
      emptyDiagnostics({
        status: res.status,
        shape: "other",
        message: "No revocation_endpoint",
      })
    )
  revocationCache.set(endpoints.discovery, body.revocation_endpoint)
  return body.revocation_endpoint
}

export interface RevokeOptions {
  /** Attempts in all, including the first. */
  attempts?: number
  /** Delay before retry n (1-based). */
  backoffMs?: (n: number) => number
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Revokes a refresh token by form POST. An empty `200` is success, including
 * for an already-invalid token. Retries network failures and `5xx` with
 * backoff, then throws the last error (research: Disconnect).
 */
export async function revokeRefreshToken(
  fetchImpl: Fetch,
  endpoints: Endpoints,
  p: { clientId: string; refreshToken: string },
  opts: RevokeOptions = {}
): Promise<void> {
  const attempts = opts.attempts ?? 3
  const backoff = opts.backoffMs ?? ((n: number) => 500 * 2 ** (n - 1))
  const sleep = opts.sleep ?? defaultSleep
  let last: OAuthError | null = null
  for (let n = 1; n <= attempts; n++) {
    try {
      const url = await revocationEndpoint(fetchImpl, endpoints)
      const res = await postForm(fetchImpl, url, {
        token: p.refreshToken,
        token_type_hint: "refresh_token",
        client_id: p.clientId,
      })
      if (res.ok) return
      throw await oauthErrorOf(res)
    } catch (error) {
      last = error instanceof OAuthError ? error : oauthNetworkError(error)
      if (last.failure !== "temporary") throw last
    }
    if (n < attempts) await sleep(backoff(n))
  }
  throw last ?? oauthNetworkError(new Error(redact("revocation failed")))
}
