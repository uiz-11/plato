// OpenAI's Sign in with ChatGPT endpoints and the constants of the plan-usage
// flow (research: Authorization, Responses behavior).
//
// Tests point Plato at the fake provider (`fake.ts`) with
// `PLATO_CHATGPT_FAKE_URL`, which only takes effect with test hooks on, so a
// deployed instance always talks to OpenAI (tasks T003).

type Env = Record<string, string | undefined>

/** The app's actual name, sent once as `agent_name_hint` (research). */
export const AGENT_NAME = "Plato"

/** The first-registration client ID. Never saved or used for a token exchange. */
export const DYNAMIC_CLIENT_ID = "dynamic_agent_client"

/** The scope that allows inference on the learner's plan. */
export const PLAN_USAGE_SCOPE = "chatgpt.tokens.use.direct"

/** Identity scopes, then the plan-usage scopes, always all requested. */
export const SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "resource.invoke",
  PLAN_USAGE_SCOPE,
] as const

/** ChatGPT Settings → Usage, the target of every **Manage usage** link (FR-005). */
export const MANAGE_USAGE_URL = "https://chatgpt.com/settings/usage"

/** ChatGPT Settings, where the learner removes Plato's grant (FR-004). */
export const CHATGPT_SETTINGS_URL = "https://chatgpt.com/settings"

/** The callback path. Only the port of `http://127.0.0.1:<port>` may vary. */
export const CALLBACK_PATH = "/auth/callback"

export interface Endpoints {
  issuer: string
  authorize: string
  token: string
  jwks: string
  /** The discovery document, which names the revocation endpoint. */
  discovery: string
  /** The Responses API base, also the OAuth `resource`. */
  api: string
}

const OPENAI: Endpoints = {
  issuer: "https://auth.openai.com",
  authorize: "https://auth.openai.com/api/accounts/authorize",
  token: "https://auth.openai.com/api/accounts/oauth/token",
  jwks: "https://auth.openai.com/.well-known/jwks.json",
  discovery: "https://auth.openai.com/.well-known/openid-configuration",
  api: "https://api.openai.com/v1",
}

/** Every endpoint under one base URL, as the fake provider serves them. */
export function endpointsAt(base: string): Endpoints {
  const b = base.replace(/\/+$/, "")
  return {
    issuer: b,
    authorize: `${b}/api/accounts/authorize`,
    token: `${b}/api/accounts/oauth/token`,
    jwks: `${b}/.well-known/jwks.json`,
    discovery: `${b}/.well-known/openid-configuration`,
    api: `${b}/v1`,
  }
}

/**
 * The fake provider's URL, when `env` may use it: test hooks on and an
 * `http://` loopback address. Browser tests run the production build with
 * test hooks, so `NODE_ENV` cannot be the guard; the loopback rule keeps a
 * stray setting from sending codes and tokens off the machine.
 */
function fakeUrl(env: Env): string | null {
  const fake = env.PLATO_CHATGPT_FAKE_URL
  if (!fake || env.PLATO_TEST_HOOKS !== "1") return null
  return isLoopbackHttp(fake) ? fake : null
}

function isLoopbackHttp(url: string): boolean {
  try {
    const u = new URL(url)
    return (
      u.protocol === "http:" &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost")
    )
  } catch {
    return false
  }
}

/**
 * OpenAI's endpoints, or the fake provider's (`fakeUrl`). `resource` stays
 * OpenAI's API in both, so a request body is the same whichever provider
 * answers it.
 */
export function providerEndpoints(env: Env = process.env): Endpoints {
  const fake = fakeUrl(env)
  return fake ? endpointsAt(fake) : OPENAI
}

/** The OAuth `resource`: always OpenAI's API URL, which the token is for. */
export const RESOURCE = OPENAI.api

/** A start-up problem when the fake provider is configured where it may not be used. */
export function providerProblem(env: Env = process.env): string | null {
  const fake = env.PLATO_CHATGPT_FAKE_URL
  if (!fake) return null
  if (env.PLATO_TEST_HOOKS !== "1")
    return "PLATO_CHATGPT_FAKE_URL is set without PLATO_TEST_HOOKS=1. It is for tests only; unset it."
  if (!isLoopbackHttp(fake))
    return `PLATO_CHATGPT_FAKE_URL must be an http://127.0.0.1 or http://localhost address, got "${fake}"`
  return null
}

/** `http://127.0.0.1:<port>/auth/callback`; never `localhost` (research). */
export function callbackUri(port: number): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`Invalid callback port ${port}`)
  return `http://127.0.0.1:${port}${CALLBACK_PATH}`
}

/** Whether `uri` is a callback URI Plato may send: loopback, our path. */
export function isCallbackUri(uri: string): boolean {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return false
  }
  return (
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    url.pathname === CALLBACK_PATH &&
    !url.search &&
    !url.hash
  )
}
