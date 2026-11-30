// ChatGPT plan-usage probe (v1.1 T001/T013). Run it on your own computer,
// because ChatGPT returns the sign-in to 127.0.0.1 on the machine that opened
// the browser. It is a diagnostic, not Plato's connection code: the ID token
// is decoded and its claims checked, but its signature is not verified.
//
//   node scripts/chatgpt-probe.ts login    sign in and grant plan usage
//   node scripts/chatgpt-probe.ts check    models, one streamed reply, web search
//   node scripts/chatgpt-probe.ts revoke   end the session and clear tokens
//
// Credentials stay in ~/.config/plato-probe/ (owner-only). The report it
// prints and saves to report.json holds no tokens, so it is safe to share.

import { createHash, randomBytes, randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  existsSync,
} from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"

const AUTH = "https://auth.openai.com"
const AUTHORIZE = `${AUTH}/api/accounts/authorize`
const TOKEN = `${AUTH}/api/accounts/oauth/token`
const API = "https://api.openai.com/v1"
// Inference base URL; overridable only to test the probe against a local fake.
const BASE = process.env.PROBE_API_BASE ?? API
const PORT = Number(process.env.PROBE_PORT ?? 1455)
const REDIRECT = `http://127.0.0.1:${PORT}/auth/callback`
const SCOPES =
  "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
const PLAN_SCOPE = "chatgpt.tokens.use.direct"

const DIR = join(homedir(), ".config", "plato-probe")
const HOST_FILE = join(DIR, "host.json")
const CRED_FILE = join(DIR, "credentials.json")
const REPORT_FILE = join(DIR, "report.json")

type Creds = {
  client_id: string
  subject: string
  email?: string
  ext_agent_host_id: string
  id_token?: string
  access_token?: string
  refresh_token?: string
  scopes: string[]
  expires_at?: number
}

function writePrivate(path: string, value: unknown) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}

function readJson<T>(path: string): T | undefined {
  return existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as T)
    : undefined
}

function hostId(): string {
  const saved = readJson<{ ext_agent_host_id: string }>(HOST_FILE)
  if (saved) return saved.ext_agent_host_id
  const id = `urn:uuid:${randomUUID()}`
  writePrivate(HOST_FILE, { ext_agent_host_id: id })
  return id
}

const b64url = (buf: Buffer) => buf.toString("base64url")

function decodeJwt(token: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString("utf8")
  )
}

function openBrowser(url: string) {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "explorer"
        : "xdg-open"
  try {
    const child = spawn(cmd, [url], { stdio: "ignore", detached: true })
    child.on("error", () => {}) // No opener: the URL is printed as well.
    child.unref()
  } catch {
    // The URL is printed as well.
  }
}

async function form(url: string, body: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  })
  const text = await res.text()
  let json: Record<string, unknown> | undefined
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    // Not JSON.
  }
  return { status: res.status, json, text }
}

function report(data: Record<string, unknown>) {
  const out = { probe: "plato-chatgpt", at: new Date().toISOString(), ...data }
  writePrivate(REPORT_FILE, out)
  console.log(JSON.stringify(out, null, 2))
  console.log(`\nSaved to ${REPORT_FILE}. It contains no tokens.`)
}

async function login() {
  const host = hostId()
  const saved = readJson<Creds>(CRED_FILE)
  const state = b64url(randomBytes(24))
  const nonce = b64url(randomBytes(24))
  const verifier = b64url(randomBytes(48))
  const challenge = b64url(createHash("sha256").update(verifier).digest())

  const params = new URLSearchParams({
    client_id: saved?.client_id ?? "dynamic_agent_client",
    ext_agent_host_id: host,
    response_type: "code",
    redirect_uri: REDIRECT,
    scope: SCOPES,
    resource: API,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: challenge,
  })
  if (saved) {
    if (saved.id_token) params.set("id_token_hint", saved.id_token)
    if (saved.email) params.set("login_hint", saved.email)
    // Ask again for plan usage if it was declined last time.
    if (!saved.scopes.includes(PLAN_SCOPE)) params.set("prompt", "consent")
  } else {
    params.set("agent_name_hint", "Plato")
  }

  const callback = await new Promise<URLSearchParams>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", REDIRECT)
      if (url.pathname !== "/auth/callback") {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" })
      res.end(
        "Plato probe: you can close this tab and go back to the terminal."
      )
      server.close()
      resolve(url.searchParams)
    })
    server.on("error", reject)
    server.listen(PORT, "127.0.0.1", () => {
      const url = `${AUTHORIZE}?${params}`
      console.log(
        `Opening ChatGPT sign-in. If no browser opens, visit:\n\n${url}\n`
      )
      openBrowser(url)
    })
  })

  if (callback.get("state") !== state)
    throw new Error("State mismatch: ignoring this callback.")
  const error = callback.get("error")
  if (error) {
    report({
      step: "login",
      outcome: "callback_error",
      error,
      error_description: callback.get("error_description"),
    })
    return
  }
  const issued = callback.get("client_id")
  if (saved && issued && issued !== saved.client_id)
    throw new Error("Callback returned a different client ID; rejected.")
  const clientId = saved?.client_id ?? issued
  if (!clientId)
    throw new Error(
      "New registration returned no client ID; registration is incomplete."
    )

  const tok = await form(TOKEN, {
    grant_type: "authorization_code",
    client_id: clientId,
    code: callback.get("code") ?? "",
    code_verifier: verifier,
    redirect_uri: REDIRECT,
    resource: API,
  })
  if (tok.status !== 200 || !tok.json) {
    report({
      step: "login",
      outcome: "token_exchange_failed",
      status: tok.status,
      body: tok.text.slice(0, 500),
    })
    return
  }

  const t = tok.json as Record<string, string | number>
  const claims = decodeJwt(String(t.id_token))
  const problems: string[] = []
  if (claims.iss !== AUTH) problems.push(`iss is ${claims.iss}`)
  const aud = claims.aud
  if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId))))
    problems.push("aud does not match client ID")
  if (claims.nonce !== nonce) problems.push("nonce mismatch")
  if (Number(claims.exp) * 1000 < Date.now()) problems.push("id token expired")
  if (saved && claims.sub !== saved.subject)
    problems.push("signed in as a different account than the saved one")
  if (problems.length) {
    report({ step: "login", outcome: "id_token_rejected", problems })
    return
  }

  const scopes = String(t.scope ?? "")
    .split(" ")
    .filter(Boolean)
    .sort()
  writePrivate(CRED_FILE, {
    client_id: clientId,
    subject: String(claims.sub),
    email: claims.email ? String(claims.email) : undefined,
    ext_agent_host_id: host,
    id_token: String(t.id_token),
    access_token: String(t.access_token),
    refresh_token: t.refresh_token ? String(t.refresh_token) : undefined,
    scopes,
    expires_at: Date.now() + Number(t.expires_in ?? 3600) * 1000,
  } satisfies Creds)

  report({
    step: "login",
    outcome: "ok",
    new_registration: !saved,
    client_id_prefix: clientId.slice(0, 7),
    granted_scopes: scopes,
    plan_usage: scopes.includes(PLAN_SCOPE) ? "on" : "off",
    got_refresh_token: Boolean(t.refresh_token),
    expires_in: t.expires_in,
    earliest_refresh_at: t.earliest_refresh_at,
  })
}

async function freshCreds(
  force = false
): Promise<{ creds: Creds; refresh?: Record<string, unknown> }> {
  const creds = readJson<Creds>(CRED_FILE)
  if (!creds?.access_token)
    throw new Error("Not signed in. Run: node scripts/chatgpt-probe.ts login")
  if (!force && (creds.expires_at ?? 0) - Date.now() > 5 * 60_000)
    return { creds }
  if (!creds.refresh_token)
    throw new Error("No refresh token saved; run login again.")
  const res = await form(TOKEN, {
    grant_type: "refresh_token",
    client_id: creds.client_id,
    refresh_token: creds.refresh_token,
    resource: API,
  })
  if (res.status !== 200 || !res.json) {
    return {
      creds,
      refresh: {
        outcome: "failed",
        status: res.status,
        body: res.text.slice(0, 500),
      },
    }
  }
  const t = res.json as Record<string, string | number>
  const next: Creds = {
    ...creds,
    access_token: String(t.access_token),
    refresh_token: t.refresh_token
      ? String(t.refresh_token)
      : creds.refresh_token,
    scopes: t.scope
      ? String(t.scope).split(" ").filter(Boolean).sort()
      : creds.scopes,
    expires_at: Date.now() + Number(t.expires_in ?? 3600) * 1000,
  }
  writePrivate(CRED_FILE, next)
  return {
    creds: next,
    refresh: {
      outcome: "ok",
      rotated: next.refresh_token !== creds.refresh_token,
      scopes: next.scopes,
    },
  }
}

type StreamResult = Record<string, unknown>

// The request-ID header name is not documented for this route, so report
// every header that looks like one.
function requestIds(headers: Headers): Record<string, string> {
  const ids: Record<string, string> = {}
  headers.forEach((value, name) => {
    if (/request[-_]?id|trace/i.test(name)) ids[name] = value
  })
  return ids
}
// Provider JSON is untyped here; the probe reports whatever shape arrives.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any

async function streamResponse(
  token: string,
  body: Record<string, unknown>
): Promise<StreamResult> {
  const started = Date.now()
  const res = await fetch(`${BASE}/responses`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ ...body, store: false, stream: true }),
  })
  const request_ids = requestIds(res.headers)
  if (res.status !== 200 || !res.body) {
    return {
      http_status: res.status,
      request_ids,
      before_stream: true,
      body: (await res.text()).slice(0, 800),
    }
  }

  const counts: Record<string, number> = {}
  let terminal: string | undefined
  let text = ""
  let error: unknown
  const itemTypes = new Set<string>()
  let citations = 0
  const citedUrls: string[] = []
  let usage: unknown
  let responseId: string | undefined

  const decoder = new TextDecoder()
  let buf = ""
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true })
    let idx
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      const data = frame
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("\n")
      if (!data || data === "[DONE]") continue
      let ev: Record<string, Loose>
      try {
        ev = JSON.parse(data)
      } catch {
        continue
      }
      const type = String(ev.type)
      counts[type] = (counts[type] ?? 0) + 1
      if (type === "response.created") responseId = ev.response?.id
      if (type === "response.output_text.delta") text += ev.delta
      if (type === "response.output_item.done" && ev.item?.type)
        itemTypes.add(ev.item.type)
      if (
        type === "response.output_text.annotation.added" &&
        ev.annotation?.type === "url_citation"
      ) {
        citations++
        if (citedUrls.length < 5) citedUrls.push(String(ev.annotation.url))
      }
      if (
        type === "response.completed" ||
        type === "response.failed" ||
        type === "response.incomplete"
      ) {
        terminal = type
        usage = ev.response?.usage
        error = ev.response?.error ?? ev.response?.incomplete_details
        for (const item of ev.response?.output ?? []) {
          if (item?.type) itemTypes.add(item.type)
          for (const part of item?.content ?? []) {
            for (const a of part?.annotations ?? []) {
              if (
                a?.type === "url_citation" &&
                !counts["response.output_text.annotation.added"]
              ) {
                citations++
                if (citedUrls.length < 5) citedUrls.push(String(a.url))
              }
            }
          }
        }
      }
      if (type === "error") error = ev
    }
  }

  return {
    http_status: res.status,
    request_ids,
    response_id: responseId,
    terminal_event: terminal ?? "stream ended without a terminal event",
    success: terminal === "response.completed",
    error,
    output_item_types: [...itemTypes],
    url_citations: citations,
    cited_urls: citedUrls,
    text: text.slice(0, 300),
    event_counts: counts,
    usage,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  }
}

async function check() {
  const forceRefresh = process.argv.includes("--refresh")
  const { creds, refresh } = await freshCreds(forceRefresh)
  const token = creds.access_token!
  const out: Record<string, unknown> = {
    step: "check",
    plan_usage: creds.scopes.includes(PLAN_SCOPE) ? "on" : "off",
    refresh: refresh ?? "not needed",
  }

  const m = await fetch(`${BASE}/models`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const mBody = await m.text()
  let listed: { slug: string; display_name?: string }[] = []
  try {
    const parsed = JSON.parse(mBody)
    listed = (parsed.models ?? [])
      .filter((x: Loose) => x.visibility === "list")
      .map((x: Loose) => ({ slug: x.slug, display_name: x.display_name }))
  } catch {
    // Reported below.
  }
  out.models = {
    http_status: m.status,
    request_ids: requestIds(m.headers),
    listed,
    body: listed.length ? undefined : mBody.slice(0, 500),
  }

  const argModel = process.argv.find((a) => a.startsWith("--model="))?.slice(8)
  const model = argModel ?? listed[0]?.slug
  if (!model) {
    report({ ...out, stopped: "No model available to test." })
    return
  }
  out.model = model

  out.plain = await streamResponse(token, {
    model,
    instructions: "You are a test probe. Follow the instruction exactly.",
    input: [{ role: "user", content: "Say exactly: Hello, world!" }],
  })

  out.web_search = await streamResponse(token, {
    model,
    instructions:
      "Use web search. Answer in one sentence and cite the page you used.",
    input: [
      {
        role: "user",
        content:
          "What is the latest stable version of Node.js, according to nodejs.org?",
      },
    ],
    tools: [{ type: "web_search" }],
    tool_choice: "required",
  })

  out.web_search_with_filters = await streamResponse(token, {
    model,
    instructions:
      "Use web search. Answer in one sentence and cite the page you used.",
    input: [
      {
        role: "user",
        content: "What is the latest stable version of Node.js?",
      },
    ],
    tools: [
      { type: "web_search", filters: { allowed_domains: ["nodejs.org"] } },
    ],
    tool_choice: "required",
    include: ["web_search_call.action.sources"],
  })

  report(out)
}

async function revoke() {
  const creds = readJson<Creds>(CRED_FILE)
  if (!creds?.refresh_token) {
    report({ step: "revoke", outcome: "nothing to revoke" })
    return
  }
  const disc = await fetch(`${AUTH}/.well-known/openid-configuration`).then(
    (r) => r.json() as Promise<Record<string, string>>
  )
  const endpoint = disc.revocation_endpoint
  let result: Record<string, unknown> = {
    revocation_endpoint: endpoint ?? "missing from discovery",
  }
  if (endpoint) {
    const res = await form(endpoint, {
      token: creds.refresh_token,
      token_type_hint: "refresh_token",
      client_id: creds.client_id,
    })
    result = { ...result, status: res.status, body: res.text.slice(0, 300) }
  }
  // Keep the client and host mapping for a later sign-in; clear the tokens.
  writePrivate(CRED_FILE, {
    ...creds,
    id_token: undefined,
    access_token: undefined,
    refresh_token: undefined,
  })
  report({ step: "revoke", ...result, tokens_cleared: true })
}

const cmd = process.argv[2]
const run =
  cmd === "login"
    ? login
    : cmd === "check"
      ? check
      : cmd === "revoke"
        ? revoke
        : undefined
if (!run) {
  console.log(
    "Usage: node scripts/chatgpt-probe.ts login | check [--refresh] [--model=<slug>] | revoke"
  )
  process.exit(1)
}
run().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
