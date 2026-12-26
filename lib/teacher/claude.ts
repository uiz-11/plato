// Starts the `claude` program for one answer, checks what it got, follows its
// output and ends it (v3 plan: A call, Failures; decisions D1 to D14). It
// neither reads nor writes the database: the caller's `close` writes the turn.

import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { userInfo } from "node:os"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"

import { MAX_TEXT } from "@/lib/tutor/pieces"

import { readProfile, type Profile } from "./profile"

export const PROGRAM = "/opt/homebrew/bin/claude"
/** An answer ends after this long, from the start of the program (FR-008). */
export const ANSWER_MS = 180_000
/** A program told to end is killed after this long. */
const KILL_MS = 1000
const LOST = "No conversation found"

export type Failure =
  "usage_limit" | "signed_out" | "could_not_reply" | "could_not_finish"

export type End =
  | { kind: "done"; words: string[] }
  | { kind: "failed"; failure: Failure; resetsAt?: number }
  | { kind: "stopped" }
  | { kind: "deleted" }

/** A call's key to the tools (D4). */
export interface ToolKey {
  /** The program's `--mcp-config` file. */
  configPath: string
  /** The tools' names, without the server's prefix. */
  names: readonly string[]
  checked(ok: boolean): void
  /** Addresses a web search of this call returned. */
  found(addresses: string[]): void
  close(): void
}

export interface Tools {
  open(turnId: string, folder: string): ToolKey
}

export interface TeacherDeps {
  /** The program's full path. */
  program: string
  /** The agent's name; without one no message gets an answer. */
  teacher: string | undefined
  home: string
  /** Where the database is. */
  dataDir: string
  tools: Tools
  /** A test's shorter time limit. */
  timeoutMs?: number
  /** A test's additions to the program's environment. */
  env?: Record<string, string>
}

export interface TeacherCall {
  turnId: string
  /** The `lesson` id. */
  chatId: string
  sessionId: string
  /** No earlier turn in the chat. */
  first: boolean
  /** The blocks of the user message. */
  content(newSession: boolean): unknown[]
  hasPiece(): boolean
  sessionLost(newId: string): void
  /** Writes the turn's row. Called exactly once, before the program is ended. */
  close(end: End): void
}

interface Running {
  chatId: string
  end(why: "stopped" | "deleted"): void
}

const g = globalThis as { __platoTeachers?: Map<string, Running> }
const running = (): Map<string, Running> => (g.__platoTeachers ??= new Map())

/** The turns this process has a program for. */
export function runningTeachers(): ReadonlySet<string> {
  return new Set(running().keys())
}

/** Ends a turn's program; false when this process runs none for it. */
export function stopTeacher(turnId: string, why: "stop" | "deleted"): boolean {
  const r = running().get(turnId)
  r?.end(why === "stop" ? "stopped" : "deleted")
  return r !== undefined
}

/** Ends every program of these chats, for a subject being deleted. */
export function abortTeachers(chatIds: ReadonlySet<string>): void {
  for (const r of running().values())
    if (chatIds.has(r.chatId)) r.end("deleted")
}

/** The closing words as pieces, cut at a line where one would be too long. */
export function cutWords(words: string): string[] {
  const out: string[] = []
  let rest = words.trim()
  while (rest.length > MAX_TEXT) {
    const head = rest.slice(0, MAX_TEXT + 1)
    let at = head.lastIndexOf("\n")
    if (at <= 0) at = head.lastIndexOf(" ")
    let skip = 1
    if (at <= 0) {
      // Never between the two halves of one character.
      at = /[\uD800-\uDBFF]/.test(rest[MAX_TEXT - 1]) ? MAX_TEXT - 1 : MAX_TEXT
      skip = 0
    }
    out.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at + skip).replace(/^\n+/, "")
  }
  out.push(rest)
  return out.filter((piece) => piece !== "")
}

/** Whether the model that came back is the one asked for (D9). */
export function sameModel(asked: string, got: string): boolean {
  if (got === asked) return true
  if (!asked.startsWith("claude-")) return got.includes(asked)
  return (
    got.startsWith(`${asked}-`) && /^\d{8}$/.test(got.slice(asked.length + 1))
  )
}

const teacherFolder = (dataDir: string) => join(resolve(dataDir), "teacher")

/**
 * At start, after the database's lock is taken: ends the programs a killed
 * Plato left, then empties the teacher's folder (D14). How many it ended.
 */
export function clearTeacherAtStart(deps: {
  program: string
  dataDir: string
}): number {
  const folder = teacherFolder(deps.dataDir)
  const ours = `--system-prompt-file ${folder}/`
  let ended = 0
  let list = ""
  try {
    list = execFileSync("ps", ["axww", "-o", "pid=,uid=,command="], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    })
  } catch (e) {
    // Without `ps` there is nothing to look with: start anyway.
    console.warn("Left teacher programs were not looked for:", String(e))
  }
  for (const line of list.split("\n")) {
    const [, pid, uid, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? []
    if (Number(uid) !== process.getuid?.()) continue
    if (!command.startsWith(`${deps.program} `) || !command.includes(ours))
      continue
    try {
      process.kill(Number(pid), "SIGKILL")
      ended++
    } catch {
      // It ended by itself.
    }
  }
  rmSync(folder, { recursive: true, force: true })
  return ended
}

function end(child: ChildProcess) {
  const gone = () => child.exitCode !== null || child.signalCode !== null
  if (gone()) return
  child.kill("SIGTERM")
  const kill = setTimeout(() => child.kill("SIGKILL"), KILL_MS)
  child.once("exit", () => clearTimeout(kill))
}

/** Runs one answer. Resolves when the program is gone and `close` was called. */
export async function runTeacher(
  deps: TeacherDeps,
  call: TeacherCall
): Promise<void> {
  const folder = join(teacherFolder(deps.dataDir), call.turnId)
  const empty = join(teacherFolder(deps.dataDir), "empty")
  let key: ToolKey | undefined
  let child: ChildProcess | undefined
  let timer: NodeJS.Timeout | undefined
  let ended = false

  const finish = (how: End) => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    try {
      call.close(how)
    } catch (e) {
      // The row stays `running` and `failOrphans` closes it; the program and
      // its files must still go.
      console.error("The teacher's turn could not be closed:", e)
    }
    key?.close()
    if (child) end(child)
  }
  const failure = (): Failure =>
    call.hasPiece() ? "could_not_finish" : "could_not_reply"
  const fail = (kind: Failure = failure(), resetsAt?: number) =>
    finish({ kind: "failed", failure: kind, resetsAt })

  /** One start of the program. True: its session was not there. */
  const attempt = (
    profile: Profile,
    opened: ToolKey,
    sessionId: string,
    resume: boolean
  ) =>
    new Promise<boolean>((done) => {
      const message = JSON.stringify({
        type: "user",
        message: { role: "user", content: call.content(!resume) },
      })
      const program = spawn(
        deps.program,
        [
          "-p",
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--verbose",
          "--system-prompt-file",
          join(folder, "prompt.md"),
          "--model",
          profile.model,
          ...(profile.effort ? ["--effort", profile.effort] : []),
          resume ? "--resume" : "--session-id",
          sessionId,
          "--system-prompt-snapshot",
          "off",
          "--tools",
          "WebSearch",
          "--mcp-config",
          opened.configPath,
          "--strict-mcp-config",
          "--setting-sources",
          "",
          "--permission-mode",
          "dontAsk",
          "--allowedTools",
          "mcp__plato",
          "WebSearch",
        ],
        {
          cwd: empty,
          env: {
            HOME: deps.home,
            USER: userInfo().username,
            PATH: "/usr/bin:/bin",
            CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
            CLAUDE_CODE_MAX_RETRIES: "3",
            CLAUDE_CODE_TMPDIR: join(folder, "tmp"),
            ...deps.env,
          } as unknown as NodeJS.ProcessEnv,
          stdio: ["pipe", "pipe", "pipe"],
        }
      )
      child = program

      let started = false
      let checked = false
      let error: string | undefined
      let resetsAt: number | undefined
      let result: { is_error?: boolean; result?: unknown } | undefined
      let stderr = ""

      const refuse = (why: string) => {
        console.warn(`The teacher's session was not as asked: ${why}.`)
        opened.checked(false)
        fail("could_not_reply")
      }
      const read = (event: Event) => {
        if (event.type === "system" && event.subtype === "init") {
          if (started) return
          started = true
          const wanted = ["WebSearch", ...opened.names.map(mcpName)].sort()
          if (event.session_id !== sessionId) return refuse("another session")
          if (!sameModel(profile.model, String(event.model)))
            return refuse("another model")
          if (
            JSON.stringify([...(event.tools ?? [])].sort()) !==
            JSON.stringify(wanted)
          )
            return refuse("other tools")
          checked = true
          opened.checked(true)
          return
        }
        if (event.type === "result") result = event
        if (!checked) {
          // An error result comes alone when a session is not there.
          const lost = resume && event.type === "result" && event.is_error
          if (event.type === "assistant" || (event.type === "result" && !lost))
            refuse("a reply before its start")
          return
        }
        if (event.type === "assistant" && event.error) error = event.error
        if (
          event.type === "rate_limit_event" &&
          event.rate_limit_info?.status === "rejected" &&
          typeof event.rate_limit_info.resetsAt === "number"
        )
          resetsAt = event.rate_limit_info.resetsAt * 1000
        if (event.type === "user") {
          const found = addressesOf(event.tool_use_result)
          if (found.length) opened.found(found)
        }
      }

      createInterface({ input: program.stdout! }).on("line", (line) => {
        if (ended) return
        try {
          read(JSON.parse(line) as Event)
        } catch (e) {
          if (!(e instanceof SyntaxError)) {
            console.error("The teacher's answer could not be followed:", e)
            fail()
          }
        }
      })
      program.stderr!.on("data", (data) => {
        stderr = (stderr + data).slice(-4000)
      })
      program.stdin!.on("error", () => {})
      program.on("error", (e) => {
        console.warn("The teacher's program did not start:", e.message)
      })
      // A process of its own that kept the pipes open must not hold the turn.
      program.on("exit", () => {
        setTimeout(() => {
          program.stdout!.destroy()
          program.stderr!.destroy()
        }, KILL_MS).unref()
      })
      program.on("close", (code) => {
        if (ended) return done(false)
        if (resume && !started && stderr.includes(LOST)) return done(true)
        if (!checked) {
          opened.checked(false)
          fail("could_not_reply")
        } else if (result && result.is_error === false && code === 0) {
          const words = call.hasPiece()
            ? []
            : cutWords(typeof result.result === "string" ? result.result : "")
          if (words.length || call.hasPiece()) finish({ kind: "done", words })
          else fail("could_not_reply")
        } else if (error === "rate_limit") fail("usage_limit", resetsAt)
        else if (error === "authentication_failed") fail("signed_out")
        else fail()
        done(false)
      })
      program.stdin!.end(message + "\n")
    })

  running().set(call.turnId, {
    chatId: call.chatId,
    end: (why) => finish({ kind: why }),
  })
  try {
    const profile = readProfile(deps.home, deps.teacher)
    if (!profile) return fail("could_not_reply")
    mkdirSync(join(folder, "tmp"), { recursive: true, mode: 0o700 })
    mkdirSync(empty, { recursive: true, mode: 0o700 })
    writeFileSync(join(folder, "prompt.md"), profile.prompt, { mode: 0o600 })
    key = deps.tools.open(call.turnId, folder)
    timer = setTimeout(() => fail(), deps.timeoutMs ?? ANSWER_MS)
    if (await attempt(profile, key, call.sessionId, !call.first)) {
      const id = randomUUID()
      call.sessionLost(id)
      await attempt(profile, key, id, false)
    }
  } catch (e) {
    console.error("The teacher could not be called:", e)
    fail()
  } finally {
    rmSync(folder, { recursive: true, force: true })
    running().delete(call.turnId)
  }
}

interface Event {
  type?: string
  subtype?: string
  session_id?: string
  model?: string
  tools?: string[]
  error?: string
  is_error?: boolean
  result?: unknown
  rate_limit_info?: { status?: string; resetsAt?: number }
  tool_use_result?: unknown
}

const mcpName = (name: string) => `mcp__plato__${name}`

/** The addresses in a web search's result: `results[].content[].url` (T002 D35). */
export function addressesOf(result: unknown): string[] {
  const results = (result as { results?: unknown } | undefined)?.results
  if (!Array.isArray(results)) return []
  return results.flatMap((r) => {
    const content = (r as { content?: unknown } | null)?.content
    if (!Array.isArray(content)) return []
    return content.flatMap((c) => {
      const url = (c as { url?: unknown } | null)?.url
      return typeof url === "string" ? [url] : []
    })
  })
}
