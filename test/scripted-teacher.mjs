// The scripted teacher (v3 T001 D16, D17): started in place of `claude`, it
// takes the same arguments, calls the tool server it is given and records each
// start under $HOME/scripted-teacher/.
import { spawn } from "node:child_process"
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const root = join(process.env.HOME, "scripted-teacher")
const calls = join(root, "calls")
const used = join(root, "used")
const sessions = join(root, "sessions")
for (const folder of [calls, used]) mkdirSync(folder, { recursive: true })

const argv = process.argv.slice(2)
const flag = (name) =>
  argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined

let input = ""
for await (const chunk of process.stdin) input += chunk
const message = JSON.parse(input)

const record = join(
  calls,
  `${String(process.hrtime.bigint()).padStart(20, "0")}-${process.pid}.json`
)
const seen = {
  pid: process.pid,
  argv,
  env: { ...process.env },
  cwd: process.cwd(),
  prompt: readFileSync(flag("--system-prompt-file"), "utf8"),
  message,
  answers: [],
}
const save = () => writeFileSync(record, JSON.stringify(seen))
save()

const send = (event) => process.stdout.write(JSON.stringify(event) + "\n")
const stop = (code) => process.stdout.write("", () => process.exit(code))

const session = flag("--resume") ?? flag("--session-id")
let known = []
try {
  known = readFileSync(sessions, "utf8").split("\n")
} catch {}

function claim() {
  const script = JSON.parse(readFileSync(join(root, "script.json"), "utf8"))
  const words = JSON.stringify(message)
  for (const [i, answer] of script.entries()) {
    if (answer.match && !words.includes(answer.match)) continue
    try {
      mkdirSync(join(used, String(i)))
      return answer
    } catch {}
  }
  return { steps: [{ words: "No answer is scripted." }] }
}

function lost() {
  process.stderr.write(`No conversation found with session ID: ${session}\n`)
  send({ type: "result", subtype: "error_during_execution", is_error: true })
  stop(1)
}

async function rpc(method, params) {
  const config = JSON.parse(readFileSync(flag("--mcp-config"), "utf8"))
  const { url, headers } = config.mcpServers.plato
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })
  return { status: res.status, body: res.ok ? await res.json() : null }
}

async function play() {
  if (flag("--resume") && !known.includes(session)) return lost()
  if (flag("--session-id") && known.includes(session)) {
    process.stderr.write(`Session ID ${session} is already in use.\n`)
    return stop(1)
  }
  const answer = claim()
  // A start made by hand has no tool server.
  const listed = await rpc("tools/list").then(
    (r) => r.body?.result.tools.map((t) => t.name) ?? [],
    () => []
  )
  const init = () => {
    appendFileSync(sessions, session + "\n")
    send({
      type: "system",
      subtype: "init",
      session_id: session,
      model: flag("--model"),
      tools: [
        ...flag("--tools").split(","),
        ...listed.map((name) => `mcp__plato__${name}`),
      ],
      ...answer.init,
    })
  }
  const steps = [...answer.steps]
  const gone = steps.findIndex((s) => s.lost)
  if (gone >= 0) {
    // What it waited before it said so.
    for (const s of steps.slice(0, gone))
      if (s.wait) await new Promise((r) => setTimeout(r, s.wait))
    return lost()
  }
  if (answer.init !== false && !steps.some((s) => s.init)) init()
  let words = ""
  for (const step of steps) {
    if (step.init) init()
    else if (step.result !== undefined) {
      words = step.result
      send({
        type: "result",
        subtype: "success",
        is_error: false,
        result: words,
      })
    } else if (step.tool) {
      const reply = await rpc("tools/call", {
        name: step.tool,
        arguments: step.args ?? {},
      })
      seen.answers.push(reply)
      save()
    } else if (step.search) {
      send({
        type: "user",
        message: { role: "user", content: [] },
        tool_use_result: {
          results: [{ content: step.search.map((url) => ({ url })) }],
        },
      })
    } else if (step.words !== undefined) {
      words = step.words
      send({
        type: "assistant",
        message: { content: [{ type: "text", text: words }] },
      })
    } else if (step.error) {
      if (step.resetsAt !== undefined)
        send({
          type: "rate_limit_event",
          rate_limit_info: { status: "rejected", resetsAt: step.resetsAt },
        })
      send({ type: "assistant", error: step.error, message: { content: [] } })
      send({
        type: "result",
        subtype: "success",
        is_error: true,
        result: "API Error: planted-error-words",
      })
      return stop(1)
    } else if (step.stderr) process.stderr.write(step.stderr + "\n")
    else if (step.limit)
      send({
        type: "rate_limit_event",
        rate_limit_info: { status: step.limit, resetsAt: step.resetsAt },
      })
    else if (step.failed) {
      send({ type: "result", subtype: "success", is_error: true, result: "x" })
      return stop(0)
    } else if (step.holdPipes) {
      // A process of its own that keeps the program's output open.
      const child = spawn("sleep", ["30"], {
        stdio: ["ignore", "inherit", "inherit"],
        detached: true,
      })
      child.unref()
      seen.child = child.pid
      save()
    } else if (step.wait) await new Promise((r) => setTimeout(r, step.wait))
    else if (step.hang) {
      if (step.ignoreTerm) process.on("SIGTERM", () => {})
      seen.hanging = true
      save()
      await new Promise(() => setInterval(() => {}, 1000))
    } else if (step.exit !== undefined) return stop(step.exit)
  }
  send({ type: "result", subtype: "success", is_error: false, result: words })
  stop(0)
}

await play()
