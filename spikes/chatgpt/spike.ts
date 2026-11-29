// T23 spike: ChatGPT plan usage for Plato. Not production code; not committed.
//
//   node spikes/chatgpt/spike.ts login           sign in via a loopback listener on 127.0.0.1:1455
//   node spikes/chatgpt/spike.ts login --paste   sign in by pasting the address the browser lands on
//                                                (the server "paste-back" flow, R20)
//   node spikes/chatgpt/spike.ts probe           run every probe and write report.json
//
// Credentials go to spikes/chatgpt/.creds.json (mode 0600, gitignored). Tokens
// are never printed. Delete the file, and remove Plato in ChatGPT settings, when done.

import { createHash, randomBytes, randomUUID } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs"
import { createServer } from "node:http"
import { createInterface } from "node:readline/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { execFile } from "node:child_process"

const HERE = dirname(fileURLToPath(import.meta.url))
const CREDS = join(HERE, ".creds.json")
const REPORT = join(HERE, "report.json")
const AUTH = "https://auth.openai.com"
const API = "https://api.openai.com/v1"
const RESOURCE = "https://api.openai.com/v1"
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
const PORT = 1455
const REDIRECT = `http://127.0.0.1:${PORT}/auth/callback`

type Creds = {
  host_id: string
  client_id?: string
  email?: string
  subject?: string
  id_token?: string
  access_token?: string
  refresh_token?: string
  token_type?: string
  expires_in?: number
  scopes?: string[]
  saved_at?: string
}

const b64url = (b: Buffer) => b.toString("base64url")
const readCreds = (): Creds =>
  existsSync(CREDS) ? JSON.parse(readFileSync(CREDS, "utf8")) : { host_id: `urn:uuid:${randomUUID()}` }
function writeCreds(c: Creds) {
  const tmp = `${CREDS}.tmp`
  writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 })
  renameSync(tmp, CREDS)
}
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString())
const redact = (s: string) => s.replace(/(eyJ[\w-]+\.[\w-]+\.[\w-]+|oaiapp_\w+|rt_[\w-]+)/g, "<redacted>")

// ---------- login ----------

async function login(paste: boolean) {
  const creds = readCreds()
  writeCreds(creds) // persist the host id before the first sign-in
  const verifier = b64url(randomBytes(32))
  const state = b64url(randomBytes(16))
  const nonce = b64url(randomBytes(16))
  const p = new URLSearchParams({
    response_type: "code",
    client_id: creds.client_id ?? "dynamic_agent_client",
    redirect_uri: REDIRECT,
    scope: SCOPE,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge: b64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    ext_agent_host_id: creds.host_id,
  })
  if (creds.client_id) {
    if (creds.id_token) p.set("id_token_hint", creds.id_token)
    if (creds.email) p.set("login_hint", creds.email)
  } else p.set("agent_name_hint", "Plato")
  const url = `${AUTH}/api/accounts/authorize?${p}`

  let callback: URL
  if (paste) {
    console.log("\nOpen this in your browser, sign in, and approve:\n\n" + url + "\n")
    console.log("The browser will then fail to load 127.0.0.1:1455. That is expected.")
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    callback = new URL((await rl.question("Paste the full address from the address bar: ")).trim())
    rl.close()
  } else {
    callback = await new Promise<URL>((resolve, reject) => {
      const srv = createServer((req, res) => {
        const u = new URL(req.url ?? "/", REDIRECT)
        if (u.pathname !== "/auth/callback") return void res.writeHead(404).end()
        res.writeHead(200, { "content-type": "text/plain" }).end("Done. You can close this tab.")
        srv.close()
        resolve(u)
      })
      srv.on("error", reject)
      srv.listen(PORT, "127.0.0.1", () => {
        console.log("\nOpening the browser. If it doesn't open, visit:\n\n" + url + "\n")
        execFile("open", [url], () => {})
      })
    })
  }

  const q = callback.searchParams
  if (q.get("state") !== state) throw new Error("state mismatch")
  if (q.get("error")) throw new Error(`authorize error: ${q.get("error")} ${q.get("error_description") ?? ""}`)
  const clientId = q.get("client_id") ?? creds.client_id
  if (!clientId) throw new Error("no client_id on the callback")
  console.log("callback params:", [...q.keys()].join(", "), "| granted scope:", q.get("scope"))

  const tok = await tokenRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code: q.get("code") ?? "",
    code_verifier: verifier,
    redirect_uri: REDIRECT,
    resource: RESOURCE,
  })
  if (!tok.ok) throw new Error(`token exchange failed: ${tok.status} ${redact(tok.text)}`)
  const id = claims(tok.json.id_token)
  if (id.iss !== AUTH || id.aud !== clientId && !(Array.isArray(id.aud) && id.aud.includes(clientId)) || id.nonce !== nonce)
    console.warn("ID token check mismatch:", { iss: id.iss, audMatches: id.aud === clientId, nonceMatches: id.nonce === nonce })
  save(creds, clientId, tok.json)
  console.log(`\nSigned in as ${id.email}. Token response fields: ${Object.keys(tok.json).join(", ")}`)
  console.log("Has plan-usage scope:", readCreds().scopes?.includes("chatgpt.tokens.use.direct"))
}

function save(c: Creds, clientId: string, t: Record<string, unknown>) {
  const id = t.id_token ? claims(String(t.id_token)) : {}
  writeCreds({
    ...c,
    client_id: clientId,
    email: (id.email as string) ?? c.email,
    subject: (id.sub as string) ?? c.subject,
    id_token: (t.id_token as string) ?? c.id_token,
    access_token: t.access_token as string,
    refresh_token: (t.refresh_token as string) ?? c.refresh_token,
    token_type: t.token_type as string,
    expires_in: t.expires_in as number,
    scopes: String(t.scope ?? "").split(" ").filter(Boolean),
    saved_at: new Date().toISOString(),
  })
}

async function tokenRequest(form: Record<string, string>) {
  const r = await fetch(`${AUTH}/api/accounts/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  })
  const text = await r.text()
  let json: any = {}
  try { json = JSON.parse(text) } catch {}
  return { ok: r.ok, status: r.status, text, json }
}

async function refresh(c: Creds) {
  return tokenRequest({ grant_type: "refresh_token", client_id: c.client_id!, refresh_token: c.refresh_token!, resource: RESOURCE })
}

// ---------- Responses ----------

type Result = {
  status: number
  requestId: string | null
  completed: boolean
  errorCode: string | null
  errorParam: string | null
  errorBody: string | null
  text: string
  output: any[]
  usage: any
  events: string[]
  ms: number
}

async function respond(token: string, body: Record<string, unknown>): Promise<Result> {
  const t0 = Date.now()
  const r = await fetch(`${API}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ store: false, stream: true, ...body }),
  })
  const res: Result = {
    status: r.status, requestId: r.headers.get("openai-request-id") ?? r.headers.get("x-request-id"),
    completed: false, errorCode: null, errorParam: null, errorBody: null, text: "", output: [], usage: null, events: [], ms: 0,
  }
  if (!r.ok || !r.body) {
    res.errorBody = redact((await r.text()).slice(0, 2000))
    try { const j = JSON.parse(res.errorBody); res.errorCode = j.error?.code ?? null; res.errorParam = j.error?.param ?? null } catch {}
    res.ms = Date.now() - t0
    return res
  }
  const dec = new TextDecoder()
  let buf = ""
  const seen = new Set<string>()
  for await (const chunk of r.body as any) {
    buf += dec.decode(chunk, { stream: true })
    let i
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i); buf = buf.slice(i + 2)
      const data = frame.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n")
      if (!data || data === "[DONE]") continue
      let ev: any
      try { ev = JSON.parse(data) } catch { continue }
      if (!seen.has(ev.type)) { seen.add(ev.type); res.events.push(ev.type) }
      if (ev.type === "response.output_text.delta") res.text += ev.delta
      if (ev.type === "response.completed" || ev.type === "response.incomplete" || ev.type === "response.failed") {
        res.completed = ev.type === "response.completed"
        res.output = ev.response?.output ?? []
        res.usage = ev.response?.usage ?? null
        res.errorCode = ev.response?.error?.code ?? ev.response?.incomplete_details?.reason ?? null
      }
      if (ev.type === "error") { res.errorCode = ev.code ?? ev.error?.code ?? null; res.errorParam = ev.param ?? ev.error?.param ?? null }
    }
  }
  res.ms = Date.now() - t0
  return res
}

const brief = (r: Result) => ({
  status: r.status, completed: r.completed, errorCode: r.errorCode, errorParam: r.errorParam,
  errorBody: r.errorBody, usage: r.usage, events: r.events, ms: r.ms, requestId: r.requestId,
  outputTypes: r.output.map((o) => o.type), text: r.text.slice(0, 200),
})

// ---------- probes ----------

const FN = {
  type: "function",
  name: "write_file",
  description: "Write a file in the work directory.",
  parameters: {
    type: "object",
    properties: { path: { type: "string" }, content: { type: "string" }, doing: { type: "string" } },
    required: ["path", "content", "doing"],
    additionalProperties: false,
  },
  strict: true,
}
const FINISH = {
  type: "function", name: "finish_stage", description: "Call when the stage's files are written.",
  parameters: { type: "object", properties: {}, additionalProperties: false }, strict: true,
}

// Candidate tool shapes. OpenAI says function tools must be "grouped in
// namespaces or supplied through additional_tools input items" but shows no
// JSON, so the spike tries each shape and records which one is accepted.
const toolShapes: Record<string, (tools: any[]) => Record<string, unknown>> = {
  flat: (tools) => ({ tools }),
  namespace: (tools) => ({ tools: [{ type: "namespace", name: "plato", description: "Plato course builder tools", tools }] }),
  additional_tools: (tools) => ({ inputPrefix: [{ type: "additional_tools", tools }] }),
}

async function probe() {
  let c = readCreds()
  if (!c.refresh_token) throw new Error("run `login` first")
  const report: Record<string, unknown> = { at: new Date().toISOString(), email: c.email, scopes: c.scopes }

  // Refresh now, so the access token is fresh, and record the rotation.
  const r1 = await refresh(c)
  report.refresh = { status: r1.status, fields: Object.keys(r1.json), error: r1.ok ? null : redact(r1.text) }
  if (!r1.ok) throw new Error(`refresh failed: ${r1.status} ${redact(r1.text)}`)
  const oldRefresh = c.refresh_token!
  save(c, c.client_id!, r1.json); c = readCreds()
  report.refreshRotates = c.refresh_token !== oldRefresh
  const token = c.access_token!

  // Models.
  const m = await fetch(`${API}/models`, { headers: { authorization: `Bearer ${token}` } })
  const mj: any = await m.json().catch(() => ({}))
  const models = (mj.models ?? []).filter((x: any) => x.visibility === "list")
  report.models = { status: m.status, topLevelKeys: Object.keys(mj), listed: models.map((x: any) => ({ slug: x.slug, display_name: x.display_name, keys: Object.keys(x) })) }
  const model = process.env.SPIKE_MODEL ?? models[0]?.slug
  if (!model) throw new Error("no listed model")
  report.model = model
  console.log("model:", model)

  const run = async (name: string, body: Record<string, unknown>) => {
    process.stdout.write(`${name} … `)
    const res = await respond(token, { model, ...body })
    console.log(res.completed ? "ok" : `${res.status} ${res.errorCode ?? ""} ${res.errorParam ?? ""}`)
    return res
  }
  const say = (t: string) => [{ type: "message", role: "user", content: t }]

  report.basic = brief(await run("basic", { instructions: "Be brief.", input: say("Reply with OK") }))
  report.systemRole = brief(await run("system role item (expect rejected)", { input: [{ type: "message", role: "system", content: "Be brief." }, ...say("Reply with OK")] }))
  report.developerRole = brief(await run("developer role item", { input: [{ type: "message", role: "developer", content: "Be brief." }, ...say("Reply with OK")] }))
  report.temperature = brief(await run("temperature (expect rejected)", { input: say("Reply with OK"), temperature: 0.2 }))
  report.reasoningInclude = brief(await run("include reasoning.encrypted_content", { input: say("Reply with OK"), include: ["reasoning.encrypted_content"] }))

  // Tool shapes.
  const shapes: Record<string, unknown> = {}
  let working: string | null = null
  for (const [name, shape] of Object.entries(toolShapes)) {
    const s = shape([FN, FINISH]) as any
    const input = [...(s.inputPrefix ?? []), ...say("Write the file notes.txt containing the word hello, then stop.")]
    const res = await run(`tools: ${name}`, { input, ...(s.tools ? { tools: s.tools } : {}) })
    shapes[name] = brief(res)
    if (!working && res.completed && res.output.some((o) => o.type === "function_call")) working = name
  }
  report.toolShapes = shapes
  report.workingToolShape = working

  // A 3-turn tool loop with history and reasoning replayed in input.
  if (working) {
    const s = toolShapes[working]([FN, FINISH]) as any
    const history: any[] = [...(s.inputPrefix ?? []), ...say(
      "Use write_file to write a.txt (\"one\"), then b.txt (\"two\"), one call per turn, then call finish_stage.")]
    const turns: unknown[] = []
    for (let turn = 0; turn < 4; turn++) {
      const res = await run(`loop turn ${turn + 1}`, {
        instructions: "You are testing a tool loop. Make exactly one tool call per turn.",
        input: history, include: ["reasoning.encrypted_content"], ...(s.tools ? { tools: s.tools } : {}),
      })
      turns.push(brief(res))
      if (!res.completed) break
      history.push(...res.output)
      const calls = res.output.filter((o) => o.type === "function_call")
      if (!calls.length || calls.some((cl) => cl.name === "finish_stage")) break
      for (const cl of calls) history.push({ type: "function_call_output", call_id: cl.call_id, output: "ok" })
    }
    report.toolLoop = { turns, replayedItemTypes: [...new Set(history.map((h) => h.type ?? h.role))] }
  }

  // Hosted web search: try the likely names.
  const ws: Record<string, unknown> = {}
  for (const type of ["web_search", "web_search_preview"]) {
    ws[type] = brief(await run(`web search: ${type}`, { input: say("Find the current URL of NASA's page explaining why the sky is blue. Cite it."), tools: [{ type }] }))
  }
  report.webSearch = ws

  // Usage of one lesson-sized write, as a proxy for one lesson of the Write stage.
  const example = readExampleCourse()
  report.lessonWrite = brief(await run("lesson-sized write", {
    instructions: "You write Plato lessons: a YAML file and a 700–1,800 word Markdown brief, following the example's schema exactly.",
    input: say(`Example course files:\n\n${example}\n\nWrite one new lesson in the same format for a course on "how mRNA vaccines work": the lesson "What mRNA is". Output the YAML, then the brief.`),
  }))

  // Reusing a replaced refresh token (expect refresh_token_reused or similar). Last, since it may invalidate the session.
  if (process.env.SPIKE_REUSE === "1") {
    const reuse = await refresh({ ...c, refresh_token: oldRefresh })
    report.refreshReuse = { status: reuse.status, body: redact(reuse.text).slice(0, 500) }
  } else report.refreshReuse = "skipped (set SPIKE_REUSE=1; may force a new sign-in)"

  writeFileSync(REPORT, JSON.stringify(report, null, 2))
  console.log(`\nWrote ${REPORT}`)
}

function readExampleCourse(): string {
  const root = join(HERE, "../../docs/v1/course-pipeline-example/courses/why-the-sky-is-blue")
  const files = ["course.yaml", "lessons/scattering-light.yaml", "lessons/scattering-light.md"]
  return files.filter((f) => existsSync(join(root, f))).map((f) => `--- ${f} ---\n${readFileSync(join(root, f), "utf8")}`).join("\n\n")
}

// ---------- main ----------

const [cmd, flag] = process.argv.slice(2)
const main = cmd === "login" ? () => login(flag === "--paste") : cmd === "probe" ? probe : null
if (!main) { console.log("usage: node spikes/chatgpt/spike.ts login [--paste] | probe"); process.exit(1) }
main().catch((e) => { console.error(redact(String(e?.stack ?? e))); process.exit(1) })
