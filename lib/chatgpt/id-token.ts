// ID-token validation (research: Validation). Checks the RS256 signature
// against the issuer's JWKS, then the issuer, audience, expiry and nonce.
// Uses node:crypto, so no JWT dependency.

import {
  createPublicKey,
  timingSafeEqual,
  verify,
  type JsonWebKey,
} from "node:crypto"

export type Fetch = typeof fetch

/** The claims Plato reads from a validated ID token. */
export interface IdentityClaims {
  sub: string
  email: string | null
  emailVerified: boolean
  name: string | null
  exp: number
}

export class IdTokenError extends Error {
  override name = "IdTokenError"
  /** The keys could not be fetched: the token may be fine. */
  constructor(
    message: string,
    readonly unavailable = false
  ) {
    super(message)
  }
}

/** Allowed clock skew, in seconds. */
const LEEWAY_S = 5

/** The JWKS request gives up after this long (as `AUTH_TIMEOUT_MS`). */
const JWKS_TIMEOUT_MS = 30_000

/** At most one JWKS fetch per minute for an unknown `kid` (research). */
const REFETCH_MS = 60_000

interface JwksCacheEntry {
  keys: Map<string, JsonWebKey>
  fetchedAt: number
}
const jwksCache = new Map<string, JwksCacheEntry>()

/** Forgets cached signing keys. For tests. */
export function clearJwksCache(): void {
  jwksCache.clear()
}

async function signingKey(
  jwksUrl: string,
  kid: string,
  fetchImpl: Fetch,
  now: number
): Promise<JsonWebKey> {
  let entry = jwksCache.get(jwksUrl)
  if (entry?.keys.has(kid)) return entry.keys.get(kid)!
  const fetched = !entry || now - entry.fetchedAt >= REFETCH_MS
  if (!entry || fetched) {
    let body: { keys?: JsonWebKey[] }
    try {
      const res = await fetchImpl(jwksUrl, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(JWKS_TIMEOUT_MS),
      })
      if (!res.ok) throw new Error(`status ${res.status}`)
      body = (await res.json()) as { keys?: JsonWebKey[] }
    } catch (error) {
      throw new IdTokenError(
        `The signing keys could not be fetched: ${error instanceof Error ? error.message : String(error)}`,
        true
      )
    }
    const keys = new Map<string, JsonWebKey>()
    for (const k of body.keys ?? [])
      if (typeof k.kid === "string" && k.kty === "RSA") keys.set(k.kid, k)
    entry = { keys, fetchedAt: now }
    jwksCache.set(jwksUrl, entry)
  }
  const key = entry.keys.get(kid)
  // Within the refetch window an unknown key may be a fresh rotation we
  // cannot see yet: a provider problem, not proof the token is bad.
  if (!key)
    throw new IdTokenError("The ID token's signing key is unknown", !fetched)
  return key
}

function decodePart(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(part, "base64url").toString("utf8")
    )
    if (typeof value === "object" && value !== null && !Array.isArray(value))
      return value as Record<string, unknown>
  } catch {
    // fall through
  }
  throw new IdTokenError("The ID token is malformed")
}

/** The payload without checking anything. Only for a token already validated. */
export function unverifiedClaims(token: string): Record<string, unknown> {
  const parts = token.split(".")
  if (parts.length !== 3) throw new IdTokenError("The ID token is malformed")
  return decodePart(parts[1])
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export interface VerifyOptions {
  issuer: string
  /** The issued client ID. */
  audience: string
  nonce: string
  jwksUrl: string
  fetch: Fetch
  /** Milliseconds since the epoch. */
  now: number
}

export async function verifyIdToken(
  token: string,
  opts: VerifyOptions
): Promise<IdentityClaims> {
  const parts = token.split(".")
  if (parts.length !== 3) throw new IdTokenError("The ID token is malformed")
  const header = decodePart(parts[0])
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid)
    throw new IdTokenError("The ID token has an unsupported signing header")
  const jwk = await signingKey(opts.jwksUrl, header.kid, opts.fetch, opts.now)
  let ok: boolean
  try {
    ok = verify(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`),
      createPublicKey({ key: jwk, format: "jwk" }),
      Buffer.from(parts[2], "base64url")
    )
  } catch {
    // A malformed published key, not a crash in the callback.
    throw new IdTokenError("The ID token's signing key is malformed")
  }
  if (!ok) throw new IdTokenError("The ID token's signature is invalid")

  const p = decodePart(parts[1])
  if (p.iss !== opts.issuer)
    throw new IdTokenError("The ID token's issuer is wrong")
  const aud = Array.isArray(p.aud) ? p.aud : [p.aud]
  if (!aud.includes(opts.audience))
    throw new IdTokenError("The ID token is for another client")
  // OIDC Core 3.1.3.7: with several audiences, or any `azp`, the
  // authorized party must be this client.
  if ((aud.length > 1 || p.azp !== undefined) && p.azp !== opts.audience)
    throw new IdTokenError("The ID token was issued to another client")
  const nowS = opts.now / 1000
  if (typeof p.exp !== "number" || p.exp + LEEWAY_S < nowS)
    throw new IdTokenError("The ID token has expired")
  if (typeof p.iat !== "number" || p.iat - LEEWAY_S > nowS)
    throw new IdTokenError("The ID token was issued in the future")
  if (typeof p.nonce !== "string" || !sameString(p.nonce, opts.nonce))
    throw new IdTokenError("The ID token's nonce does not match")
  if (typeof p.sub !== "string" || !p.sub.trim())
    throw new IdTokenError("The ID token has no subject")
  if (p.sid !== undefined && (typeof p.sid !== "string" || !p.sid.trim()))
    throw new IdTokenError("The ID token has an invalid session identifier")

  const email = typeof p.email === "string" && p.email ? p.email : null
  return {
    sub: p.sub,
    email,
    emailVerified: email !== null && p.email_verified === true,
    name: typeof p.name === "string" && p.name.trim() ? p.name : null,
    exp: p.exp,
  }
}
