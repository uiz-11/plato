// Provider failures, classified once so the connection state, the build
// runner and the UI agree on what each one means (research: Errors; spec
// FR-003, FR-011, FR-012). Diagnostics keep the status, body shape, code and
// request ID, never a credential.

/** What a failed request means for Plato. */
export const FAILURE_KINDS = [
  /** The plan or app usage limit (FR-011). Waits for Continue. */
  "usage_limit",
  /** ChatGPT refused usage for the account, workspace or policy (*Not eligible*). */
  "not_eligible",
  /** The grant no longer authorizes plan usage (*Plan usage off*). */
  "plan_usage_off",
  /** ChatGPT no longer accepts the session (*Needs reconnecting*). */
  "needs_reconnecting",
  /** Worth retrying with bounded backoff; credentials are kept. */
  "temporary",
  /** The stream ended without a terminal event. The step may be repeated. */
  "interrupted",
  /** `response.incomplete`, or `response.failed` without a known code. */
  "failed",
  /** Plato sent something the preview does not accept: a builder defect. */
  "unsupported",
  /** The caller aborted the request (a switch, disconnect or cancel). */
  "aborted",
  /** Plato is misconfigured, such as an invalid client. Not retried. */
  "configuration",
] as const
export type FailureKind = (typeof FAILURE_KINDS)[number]

/** Shape of the error body, kept for diagnostics (research: Errors). */
export type BodyShape = "error" | "detail" | "other" | "none"

export interface Diagnostics {
  status: number | null
  shape: BodyShape
  code: string | null
  /** `error.param`, such as the tool an account does not support. */
  param: string | null
  /** `openai-request-id` or `x-request-id`, else the streamed response ID. */
  requestId: string | null
  /** A short, redacted message for logs. Never shown to the learner as is. */
  message: string | null
}

export class ProviderError extends Error {
  override name = "ProviderError"
  constructor(
    readonly kind: FailureKind,
    readonly diagnostics: Diagnostics,
    message = describe(kind, diagnostics)
  ) {
    super(message)
  }

  /** Whether repeating the same request later may succeed. */
  get retryable(): boolean {
    return this.kind === "temporary" || this.kind === "interrupted"
  }
}

function describe(kind: FailureKind, d: Diagnostics): string {
  const parts: string[] = [kind]
  if (d.status !== null) parts.push(String(d.status))
  if (d.code) parts.push(d.code)
  if (d.param) parts.push(`param=${d.param}`)
  if (d.requestId) parts.push(`request=${d.requestId}`)
  return `ChatGPT request failed: ${parts.join(" ")}`
}

export const emptyDiagnostics = (
  over: Partial<Diagnostics> = {}
): Diagnostics => ({
  status: null,
  shape: "none",
  code: null,
  param: null,
  requestId: null,
  message: null,
  ...over,
})

// Bearer tokens, JWTs, and long opaque strings that may be credentials.
const SECRETISH = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  /\b(?:access|refresh|id)_token["'=:\s]+[^\s"',}]+/gi,
  /\b[A-Za-z0-9_-]{40,}\b/g,
]

/** Removes anything that may be a credential, and caps the length. */
export function redact(text: string, max = 300): string {
  let out = text
  for (const re of SECRETISH) out = out.replace(re, "[redacted]")
  return out.length > max ? `${out.slice(0, max)}…` : out
}

/** The request ID from response headers, if any (research: Request IDs). */
export function requestIdOf(headers: Headers): string | null {
  return headers.get("openai-request-id") ?? headers.get("x-request-id")
}

const CODE_KINDS: Record<string, FailureKind> = {
  subscription_sharing_usage_limit_exceeded: "usage_limit",
  subscription_sharing_user_not_eligible: "not_eligible",
  subscription_sharing_usage_unavailable: "temporary",
  subscription_sharing_user_unavailable: "temporary",
  subscription_sharing_invalid_user: "needs_reconnecting",
  chatpass_v2_scope_not_authorized: "plan_usage_off",
  chatpass_v2_invalid_authorization_context: "plan_usage_off",
  subscription_sharing_unsupported_capability: "unsupported",
  subscription_sharing_route_not_supported: "unsupported",
}

/** Whether research's error table names `code`. */
export function isKnownCode(code: string): boolean {
  return Object.hasOwn(CODE_KINDS, code)
}

/**
 * The kind of a Responses-layer error code, or of a bare status when there is
 * no code. A `{detail}` admission failure has only its status: `401` is a
 * rejected identity or permission, `403` a policy such as the serving region,
 * `503` temporary (research: Errors).
 */
export function classify(
  status: number | null,
  code: string | null
): FailureKind {
  if (code && isKnownCode(code)) return CODE_KINDS[code]
  if (status === null) return "temporary"
  if (status === 401) return "needs_reconnecting"
  if (status === 403) return "not_eligible"
  if (status === 429 || status === 408 || status >= 500) return "temporary"
  return "unsupported"
}

/**
 * Reads an error response's body into diagnostics. Handles the standard
 * `{error: {code, param, message}}`, an admission `{detail}`, and anything else.
 */
export async function diagnosticsOf(res: Response): Promise<Diagnostics> {
  const requestId = requestIdOf(res.headers)
  let text = ""
  try {
    text = await res.text()
  } catch {
    // the body is lost; the status still classifies it
  }
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  return { status: res.status, requestId, ...bodyDiagnostics(body, text) }
}

/** The code, param, message and shape of an error body or `response.error`. */
export function bodyDiagnostics(
  body: unknown,
  raw = ""
): Pick<Diagnostics, "shape" | "code" | "param" | "message"> {
  if (isRecord(body) && isRecord(body.error)) return errorObject(body.error)
  if (isRecord(body) && "detail" in body)
    return {
      shape: "detail",
      code: null,
      param: null,
      message: redact(
        String(
          typeof body.detail === "string"
            ? body.detail
            : JSON.stringify(body.detail)
        )
      ),
    }
  // A bare error object, such as `response.error` from a stream.
  if (isRecord(body) && typeof body.code === "string") return errorObject(body)
  return {
    shape: raw ? "other" : "none",
    code: null,
    param: null,
    message: raw ? redact(raw) : null,
  }
}

function errorObject(e: Record<string, unknown>) {
  return {
    shape: "error" as const,
    code: typeof e.code === "string" ? e.code : null,
    param: typeof e.param === "string" ? e.param : null,
    message: typeof e.message === "string" ? redact(e.message) : null,
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

// ---------------------------------------------------------------------------
// OAuth

/**
 * Token-endpoint codes that mean the refresh token is unusable: clear it and
 * reauthorize with the saved client ID (research: Tokens).
 */
const UNUSABLE_REFRESH = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
])

export type OAuthFailure =
  /** The refresh token or code can no longer be used. */
  | "unusable"
  /** `invalid_client`: fix the client configuration. */
  | "invalid_client"
  /** A network failure or `5xx`. Credentials are kept. */
  | "temporary"
  /** Anything else the endpoint refused. */
  | "refused"

export class OAuthError extends Error {
  override name = "OAuthError"
  constructor(
    readonly failure: OAuthFailure,
    readonly diagnostics: Diagnostics
  ) {
    super(
      `ChatGPT sign-in request failed: ${failure}` +
        (diagnostics.status !== null ? ` ${diagnostics.status}` : "") +
        (diagnostics.code ? ` ${diagnostics.code}` : "") +
        (diagnostics.requestId ? ` request=${diagnostics.requestId}` : "")
    )
  }
}

/** Reads an OAuth error response (`{error, error_description}`). */
export async function oauthErrorOf(res: Response): Promise<OAuthError> {
  const requestId = requestIdOf(res.headers)
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  const code =
    isRecord(body) && typeof body.error === "string"
      ? body.error
      : isRecord(body) &&
          isRecord(body.error) &&
          typeof body.error.code === "string"
        ? body.error.code
        : null
  const description =
    isRecord(body) && typeof body.error_description === "string"
      ? redact(body.error_description)
      : null
  const d = emptyDiagnostics({
    status: res.status,
    shape:
      body === null
        ? "none"
        : isRecord(body) && "error" in body
          ? "error"
          : "other",
    code,
    requestId,
    message: description,
  })
  if (res.status >= 500 || res.status === 429)
    return new OAuthError("temporary", d)
  if (code && UNUSABLE_REFRESH.has(code)) return new OAuthError("unusable", d)
  if (code === "invalid_client") return new OAuthError("invalid_client", d)
  return new OAuthError("refused", d)
}

/** A network failure reaching the auth server. */
export function oauthNetworkError(error: unknown): OAuthError {
  return new OAuthError(
    "temporary",
    emptyDiagnostics({
      message: redact(error instanceof Error ? error.message : String(error)),
    })
  )
}
