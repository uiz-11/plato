// A home, a data folder, the scripted teacher and a stand-in for the tools
// (v3 T001 D4, D16), for tests of `lib/teacher/`.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
} from "node:fs"
import { writeFileSync, rmSync, realpathSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { AddressInfo } from "node:net"

import type {
  End,
  TeacherCall,
  TeacherDeps,
  ToolKey,
} from "@/lib/teacher/claude"

export const TEACHER = "test-teacher"
const SCRIPTED = resolve("test/scripted-teacher.mjs")

interface Key {
  turnId: string
  open: boolean
  gate: Promise<boolean>
  checked: boolean[]
  found: string[]
  pieces: string[]
}

export interface Made {
  call: TeacherCall
  ends: End[]
  lost: string[]
  key(): Key | undefined
}

export interface Script {
  match?: string
  init?: Record<string, unknown> | false
  steps: Record<string, unknown>[]
}

export interface Start {
  pid: number
  argv: string[]
  env: Record<string, string>
  cwd: string
  prompt: string
  message: { message: { content: { type: string; text?: string }[] } }
  answers: { status: number; body: { result: { isError?: boolean } } | null }[]
  hanging?: boolean
  child?: number
}

export async function teacherWorld(opts: { gateMs?: number } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plato-teacher-")))
  const home = join(root, "home")
  const dataDir = join(root, "data")
  const agents = join(home, ".claude", "agents")
  const classroom = join(home, ".claude", "agent-memory", TEACHER, "classroom")
  for (const folder of [
    agents,
    classroom,
    dataDir,
    join(home, "scripted-teacher"),
  ])
    mkdirSync(folder, { recursive: true })
  const profile = (header = "model: claude-test-1\neffort: medium") =>
    writeFileSync(
      join(agents, `${TEACHER}.md`),
      `---\nname: ${TEACHER}\n${header}\n---\n\nPROFILE TEXT\n`
    )
  profile()
  writeFileSync(join(classroom, "lesson-rules.md"), "RULES TEXT\n")

  const program = join(root, "claude")
  writeFileSync(
    program,
    `#!/bin/bash\nexec -a "$0" "${process.execPath}" "${SCRIPTED}" "$@"\n`
  )
  chmodSync(program, 0o755)

  const keys = new Map<string, Key & { pass(ok: boolean): void }>()
  const names = ["write_page", "name_subject"]
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    const key = keys.get(String(req.headers.authorization))
    if (!key?.open) return void res.writeHead(401).end()
    if (req.method !== "POST") return void res.writeHead(405).end()
    const rpc = JSON.parse(body)
    if (rpc.id === undefined) return void res.writeHead(202).end()
    let result: unknown = {}
    if (rpc.method === "initialize")
      result = {
        protocolVersion: rpc.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "plato", version: "0" },
      }
    if (rpc.method === "tools/list")
      result = {
        tools: names.map((name) => ({
          name,
          description: name,
          inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
          },
        })),
      }
    if (rpc.method === "tools/call") {
      const passed = await Promise.race([
        key.gate,
        new Promise<boolean>((r) =>
          setTimeout(() => r(false), opts.gateMs ?? 5000)
        ),
      ])
      const ok = passed && key.open
      if (ok) key.pieces.push(String(rpc.params.arguments.text))
      result = {
        isError: !ok,
        content: [{ type: "text", text: ok ? "Shown." : "Closed." }],
      }
    }
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }))
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`

  const tools = {
    open(turnId: string, folder: string): ToolKey {
      const bearer = `Bearer ${crypto.randomUUID()}`
      let pass!: (ok: boolean) => void
      const gate = new Promise<boolean>((r) => (pass = r))
      const key = {
        turnId,
        open: true,
        gate,
        pass,
        checked: [] as boolean[],
        found: [] as string[],
        pieces: [] as string[],
      }
      keys.set(bearer, key)
      const configPath = join(folder, "mcp.json")
      writeFileSync(
        configPath,
        JSON.stringify({
          mcpServers: {
            plato: { type: "http", url, headers: { Authorization: bearer } },
          },
        }),
        { mode: 0o600 }
      )
      return {
        configPath,
        names,
        checked: (ok) => {
          key.checked.push(ok)
          pass(ok)
        },
        found: (addresses) => key.found.push(...addresses),
        close: () => {
          key.open = false
          pass(false)
        },
      }
    },
  }

  const deps: TeacherDeps = { program, teacher: TEACHER, home, dataDir, tools }
  const keyOf = (turnId: string) =>
    [...keys.values()].find((k) => k.turnId === turnId)

  return {
    root,
    home,
    dataDir,
    classroom,
    program,
    deps,
    profile,
    script(answers: Script[]) {
      rmSync(join(home, "scripted-teacher", "used"), {
        recursive: true,
        force: true,
      })
      writeFileSync(
        join(home, "scripted-teacher", "script.json"),
        JSON.stringify(answers)
      )
    },
    /** Every start of the scripted teacher, in order. */
    starts(): Start[] {
      const folder = join(home, "scripted-teacher", "calls")
      try {
        return readdirSync(folder)
          .sort()
          .map((f) => JSON.parse(readFileSync(join(folder, f), "utf8")))
      } catch {
        return []
      }
    },
    call(over: Partial<TeacherCall> = {}): Made {
      const turnId = over.turnId ?? crypto.randomUUID()
      const ends: End[] = []
      const lost: string[] = []
      const call: TeacherCall = {
        turnId,
        chatId: "chat-1",
        sessionId: crypto.randomUUID(),
        first: true,
        content: (newSession) => [
          { type: "text", text: `new_session: ${newSession}` },
        ],
        hasPiece: () => (keyOf(turnId)?.pieces.length ?? 0) > 0,
        sessionLost: (id) => lost.push(id),
        close: (end) => ends.push(end),
        ...over,
      }
      return { call, ends, lost, key: () => keyOf(turnId) }
    },
    async close() {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      // A teacher the test left running may still write as its folder goes.
      rmSync(root, { recursive: true, force: true, maxRetries: 10 })
    },
  }
}
