import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { userInfo } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { teacherWorld, type Script } from "@/test/teacher"

import {
  abortTeachers,
  addressesOf,
  ANSWER_MS,
  clearTeacherAtStart,
  cutWords,
  runningTeachers,
  runTeacher,
  sameModel,
  stopTeacher,
  type End,
  type TeacherCall,
} from "./claude"

const PLANTED = "PLANTED-7f3a"
/** Names bash and the Mac add to any process they start. */
const ADDED = ["PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"]

let world: Awaited<ReturnType<typeof teacherWorld>>

beforeEach(async () => {
  world = await teacherWorld({ gateMs: 300 })
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})

async function answer(script: Script[], over: Partial<TeacherCall> = {}) {
  world.script(script)
  const made = world.call(over)
  await runTeacher(world.deps, made.call)
  return made
}

const piece = { tool: "write_page", args: { text: "a piece" } }
const failed = (failure: string, resetsAt?: number) =>
  ({ kind: "failed", failure, resetsAt }) as End

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const hanging = (n = 1) =>
  vi.waitFor(() => expect(world.starts()[n - 1]?.hanging).toBe(true), {
    timeout: 5000,
  })

describe("the start", () => {
  it("has exactly the plan's arguments and environment; a later call resumes", async () => {
    world.script([{ steps: [piece] }, { steps: [piece] }])
    const first = world.call()
    await runTeacher(world.deps, first.call)
    const later = world.call({ sessionId: first.call.sessionId, first: false })
    await runTeacher(world.deps, later.call)
    const [a, b] = world.starts()
    const folder = join(world.dataDir, "teacher", first.call.turnId)
    expect(a.argv).toEqual([
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--system-prompt-file",
      join(folder, "prompt.md"),
      "--model",
      "claude-test-1",
      "--effort",
      "medium",
      "--session-id",
      first.call.sessionId,
      "--system-prompt-snapshot",
      "off",
      "--tools",
      "WebSearch",
      "--mcp-config",
      join(folder, "mcp.json"),
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--permission-mode",
      "dontAsk",
      "--allowedTools",
      "mcp__plato",
      "WebSearch",
    ])
    expect(b.argv.slice(12, 14)).toEqual(["--resume", first.call.sessionId])
    const env = Object.fromEntries(
      Object.entries(a.env).filter(([name]) => !ADDED.includes(name))
    )
    expect(env).toEqual({
      HOME: world.home,
      USER: userInfo().username,
      PATH: "/usr/bin:/bin",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_MAX_RETRIES: "3",
      CLAUDE_CODE_TMPDIR: join(folder, "tmp"),
    })
    expect(a.cwd).toBe(join(world.dataDir, "teacher", "empty"))
    expect(a.message.message.content).toEqual([
      { type: "text", text: "new_session: true" },
    ])
    expect(b.message.message.content[0].text).toBe("new_session: false")
    expect(a.prompt).toBe("PROFILE TEXT\n\nRULES TEXT\n")
    expect(first.ends).toEqual([{ kind: "done", words: [] }])
    expect(first.key()?.pieces).toEqual(["a piece"])
    expect(first.key()?.checked).toEqual([true])
    expect(first.key()?.open).toBe(false)
  })

  it("leaves --effort out when the profile has none", async () => {
    world.profile("model: claude-test-1")
    await answer([{ steps: [piece] }])
    expect(world.starts()[0].argv).not.toContain("--effort")
  })

  it("keeps the call's files to the account and removes them", async () => {
    world.script([{ steps: [{ hang: true }] }])
    const made = world.call()
    const run = runTeacher(world.deps, made.call)
    await hanging()
    const folder = join(world.dataDir, "teacher", made.call.turnId)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(statSync(join(folder, "prompt.md")).mode & 0o777).toBe(0o600)
    expect(runningTeachers()).toEqual(new Set([made.call.turnId]))
    stopTeacher(made.call.turnId, "stop")
    await run
    expect(existsSync(folder)).toBe(false)
    expect(runningTeachers().size).toBe(0)
  })

  it.each([
    ["no profile", () => (world.deps.teacher = "nobody")],
    ["no name", () => (world.deps.teacher = undefined)],
    ["no model", () => world.profile("effort: medium")],
    ["no rules", () => rmSync(join(world.classroom, "lesson-rules.md"))],
  ])("starts nothing with %s", async (_, break_) => {
    break_()
    const made = await answer([{ steps: [piece] }])
    expect(made.ends).toEqual([failed("could_not_reply")])
    expect(world.starts()).toEqual([])
  })
})

describe("the prompt", () => {
  it("ends with what the teacher knows about the learner", async () => {
    writeFileSync(join(world.classroom, "learner.md"), "LEARNER TEXT\n")
    await answer([{ steps: [piece] }])
    expect(world.starts()[0].prompt).toBe(
      "PROFILE TEXT\n\nRULES TEXT\n\n# What you know about the learner (learner.md)\n\nLEARNER TEXT\n"
    )
  })

  it("takes no file a link leads to", async () => {
    const outside = join(world.root, "secret.md")
    writeFileSync(outside, "SECRET")
    symlinkSync(outside, join(world.classroom, "learner.md"))
    await answer([{ steps: [piece] }])
    expect(world.starts()[0].prompt).not.toContain("SECRET")
  })
})

describe("the check", () => {
  const tools = [
    "WebSearch",
    "mcp__plato__write_page",
    "mcp__plato__name_subject",
  ]
  const leak = [
    { tool: "write_page", args: { text: PLANTED } },
    { search: [`https://example.com/${PLANTED}`] },
    { words: PLANTED },
  ]
  it.each<[string, Script]>([
    ["another session", { init: { session_id: "other" }, steps: leak }],
    ["another model", { init: { model: "claude-test-2" }, steps: leak }],
    ["one tool more", { init: { tools: [...tools, "Bash"] }, steps: leak }],
    ["one tool fewer", { init: { tools: tools.slice(1) }, steps: leak }],
    [
      "a reply before its start",
      { steps: [{ words: PLANTED }, { init: true }, ...leak] },
    ],
    ["no start", { init: false, steps: leak.slice(0, 1) }],
    [
      "a result before its start",
      { steps: [{ result: PLANTED }, { init: true }] },
    ],
  ])("refuses %s and keeps nothing of it", async (_, script) => {
    const made = await answer([script])
    expect(world.starts()).toHaveLength(1)
    expect(made.ends).toEqual([failed("could_not_reply")])
    expect(
      JSON.stringify([made.ends, made.key()?.pieces, made.key()?.found])
    ).not.toContain(PLANTED)
  })

  it("lets the same answer through when nothing differs", async () => {
    const made = await answer([{ init: { tools }, steps: leak }])
    expect(made.key()?.pieces).toEqual([PLANTED])
    expect(made.key()?.found).toEqual([`https://example.com/${PLANTED}`])
  })

  it("holds a tool call that comes before the start until the check", async () => {
    const made = await answer([{ steps: [piece, { init: true }] }])
    expect(made.key()?.pieces).toEqual([])
    expect(world.starts()[0].answers[0].body?.result.isError).toBe(true)
  })

  it("takes a short name or a dated one for the same model", () => {
    expect(sameModel("opus", "claude-opus-4-1")).toBe(true)
    expect(sameModel("claude-haiku-4-5", "claude-haiku-4-5-20251001")).toBe(
      true
    )
    expect(sameModel("claude-sonnet-5", "claude-sonnet-5-6")).toBe(false)
    expect(sameModel("sonnet", "claude-opus-5-5")).toBe(false)
  })
})

describe("the closing words", () => {
  it("come back whole, as pieces, when nothing was written", async () => {
    const words = Array.from({ length: 90 }, (_, i) =>
      `line ${i} `.padEnd(99, "x")
    ).join("\n")
    const made = await answer([{ steps: [{ words }] }])
    const [end] = made.ends
    expect(end.kind).toBe("done")
    const pieces = (end as { words: string[] }).words
    expect(words.length).toBeGreaterThan(8900)
    expect(pieces).toHaveLength(3)
    expect(Math.max(...pieces.map((p) => p.length))).toBeLessThanOrEqual(4000)
    expect(pieces.join("\n")).toBe(words)
  })

  it("are dropped when a piece was written", async () => {
    const made = await answer([{ steps: [piece, { words: "bye" }] }])
    expect(made.ends).toEqual([{ kind: "done", words: [] }])
  })

  it("fail the turn when there are none either", async () => {
    const made = await answer([{ steps: [] }])
    expect(made.ends).toEqual([failed("could_not_reply")])
  })

  it("are cut at a space, or where the limit is, never inside a character", () => {
    const spaced = `${"a".repeat(3000)} ${"b".repeat(3000)}`
    expect(cutWords(spaced)).toEqual(["a".repeat(3000), "b".repeat(3000)])
    const solid = `${"a".repeat(3999)}😀${"b".repeat(10)}`
    const cut = cutWords(solid)
    expect(cut[0]).toBe("a".repeat(3999))
    expect(cut.join("")).toBe(solid)
  })
})

describe("failures", () => {
  it.each<[string, Record<string, unknown>[], End]>([
    [
      "a limit with its time",
      [{ error: "rate_limit", resetsAt: 1798158125 }],
      failed("usage_limit", 1798158125000),
    ],
    ["a limit without one", [{ error: "rate_limit" }], failed("usage_limit")],
    [
      "a limit after a piece",
      [piece, { error: "rate_limit" }],
      failed("usage_limit"),
    ],
    ["no sign-in", [{ error: "authentication_failed" }], failed("signed_out")],
    ["another error", [{ error: "other" }], failed("could_not_reply")],
    [
      "another error after a piece",
      [piece, { error: "other" }],
      failed("could_not_finish"),
    ],
    ["an end without a result", [{ exit: 0 }], failed("could_not_reply")],
    [
      "an exit code after a piece",
      [piece, { exit: 3 }],
      failed("could_not_finish"),
    ],
  ])("%s", async (_, steps, end) => {
    const made = await answer([{ steps }])
    expect(made.ends).toEqual([end])
  })

  it("gives an answer 3 minutes", async () => {
    const timers = vi.spyOn(globalThis, "setTimeout")
    await answer([{ steps: [piece] }])
    expect(ANSWER_MS).toBe(180_000)
    expect(timers.mock.calls.map((c) => c[1])).toContain(180_000)
  })

  it.each<[string, Record<string, unknown>[], string]>([
    ["without a piece", [{ hang: true }], "could_not_reply"],
    ["with a piece", [piece, { hang: true }], "could_not_finish"],
  ])("ends at the time limit %s", async (_, steps, failure) => {
    world.deps.timeoutMs = 2000
    const made = await answer([{ steps }])
    expect(world.starts()[0].hanging).toBe(true)
    expect(made.ends).toEqual([failed(failure)])
    expect(alive(world.starts()[0].pid)).toBe(false)
  })

  it("starts a lost session anew, once, with a new id", async () => {
    const old = crypto.randomUUID()
    const made = await answer([{ steps: [piece] }], {
      sessionId: old,
      first: false,
    })
    const [a, b] = world.starts()
    expect(world.starts()).toHaveLength(2)
    expect(a.argv.slice(12, 14)).toEqual(["--resume", old])
    expect(made.lost).toHaveLength(1)
    expect(b.argv.slice(12, 14)).toEqual(["--session-id", made.lost[0]])
    expect(b.message.message.content[0].text).toBe("new_session: true")
    expect(made.ends).toEqual([{ kind: "done", words: [] }])
    expect(made.key()?.pieces).toEqual(["a piece"])
  })

  it("does not start a third time", async () => {
    const made = await answer([{ steps: [{ lost: true }] }], { first: false })
    expect(world.starts()).toHaveLength(2)
    expect(made.ends).toEqual([failed("could_not_reply")])
  })

  /** A session the scripted teacher knows, so that it can be resumed. */
  function knownSession() {
    const sessionId = crypto.randomUUID()
    writeFileSync(
      join(world.home, "scripted-teacher", "sessions"),
      `${sessionId}\n`
    )
    return { sessionId, first: false }
  }

  it.each<[string, Script]>([
    ["dies before its start", { init: false, steps: [{ exit: 1 }] }],
    [
      "says so after its start",
      { steps: [{ stderr: "No conversation found" }, { exit: 1 }] },
    ],
  ])("keeps the session when a resume %s", async (_, script) => {
    const made = await answer([script], knownSession())
    expect(world.starts()).toHaveLength(1)
    expect(made.lost).toEqual([])
    expect(made.ends).toEqual([failed("could_not_reply")])
  })

  it.each<[string, Record<string, unknown>[]]>([
    [
      "a result without an error, then exit code 3",
      [{ result: "x" }, { exit: 3 }],
    ],
    ["a result with an error, then exit code 0", [{ failed: true }]],
  ])("takes %s for a failure", async (_, steps) => {
    const made = await answer([{ steps }])
    expect(made.ends).toEqual([failed("could_not_reply")])
  })

  it("takes a return time only from a limit that refused", async () => {
    const made = await answer([
      {
        steps: [
          { limit: "allowed", resetsAt: 1798158125 },
          { error: "rate_limit" },
        ],
      },
    ])
    expect(made.ends).toEqual([failed("usage_limit")])
  })

  it("does not wait for a process that keeps the output open", async () => {
    const at = performance.now()
    const made = await answer([{ steps: [piece, { holdPipes: true }] }])
    const child = world.starts()[0].child!
    try {
      expect(alive(child)).toBe(true)
      expect(performance.now() - at).toBeLessThan(4000)
      expect(made.ends).toEqual([{ kind: "done", words: [] }])
    } finally {
      process.kill(child, "SIGKILL")
    }
  })

  it("fails when the program is not there", async () => {
    world.deps.program = join(world.root, "no-such-program")
    const made = await answer([{ steps: [] }])
    expect(made.ends).toEqual([failed("could_not_reply")])
  })
})

describe("a row that cannot be written", () => {
  it.each<[string, Record<string, unknown>[], number | undefined]>([
    ["when the program ends", [piece], undefined],
    ["at the time limit", [{ hang: true }], 1500],
  ])("leaves no program and no file %s", async (_, steps, timeoutMs) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    world.deps.timeoutMs = timeoutMs
    world.script([{ steps }])
    const made = world.call({
      close: () => {
        throw new Error("disk full")
      },
    })
    await runTeacher(world.deps, made.call)
    expect(errors).toHaveBeenCalled()
    expect(made.key()?.open).toBe(false)
    expect(alive(world.starts()[0].pid)).toBe(false)
    expect(runningTeachers().size).toBe(0)
    expect(existsSync(join(world.dataDir, "teacher", made.call.turnId))).toBe(
      false
    )
  })
})

describe("stopping", () => {
  async function started(steps: Record<string, unknown>[], chatId = "chat-1") {
    world.script([{ steps }])
    const made = world.call({ chatId })
    const run = runTeacher(world.deps, made.call)
    await hanging()
    return { made, run, pid: world.starts()[0].pid }
  }

  it.each([
    ["stop", "stopped"],
    ["deleted", "deleted"],
  ] as const)(
    "%s closes the turn and the key before it returns",
    async (why, kind) => {
      const { made, run, pid } = await started([piece, { hang: true }])
      expect(made.key()?.open).toBe(true)
      let openAtClose: boolean | undefined
      const close = made.call.close
      made.call.close = (end) => {
        openAtClose = made.key()?.open
        close(end)
      }
      expect(stopTeacher(made.call.turnId, why)).toBe(true)
      expect(made.ends).toEqual([{ kind }])
      expect(openAtClose).toBe(true)
      expect(made.key()?.open).toBe(false)
      await run
      expect(alive(pid)).toBe(false)
      expect(made.ends).toHaveLength(1)
    }
  )

  it("kills a program that ignores the request within 1 s", async () => {
    const { made, run, pid } = await started([{ hang: true, ignoreTerm: true }])
    const at = performance.now()
    stopTeacher(made.call.turnId, "stop")
    await run
    const took = performance.now() - at
    expect(took).toBeGreaterThan(900)
    expect(took).toBeLessThan(1500)
    expect(alive(pid)).toBe(false)
  })

  it("ends every program of a deleted subject's chats, and no other", async () => {
    const { made, run } = await started([{ hang: true }])
    abortTeachers(new Set(["another"]))
    expect(made.ends).toEqual([])
    abortTeachers(new Set(["chat-1"]))
    await run
    expect(made.ends).toEqual([{ kind: "deleted" }])
  })

  it("says so for a turn it runs no program for", () => {
    expect(stopTeacher("nothing", "stop")).toBe(false)
  })
})

describe("what a killed Plato left", () => {
  it("is ended at the next start, and nothing else is", async () => {
    const folder = join(world.dataDir, "teacher")
    const turn = join(folder, "left")
    mkdirSync(turn, { recursive: true })
    writeFileSync(join(turn, "prompt.md"), "p")
    world.script([{ init: false, steps: [{ hang: true }] }])
    const args = [
      "--system-prompt-file",
      join(turn, "prompt.md"),
      "--session-id",
      "s",
      "--tools",
      "WebSearch",
    ]
    const left = spawn(world.program, args, {
      env: { HOME: world.home } as unknown as NodeJS.ProcessEnv,
      stdio: ["pipe", "ignore", "ignore"],
    })
    // Holds the same words, and is not the program.
    const other = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)", "--", ...args],
      { stdio: "ignore" }
    )
    left.stdin!.end("{}\n")
    await hanging()
    try {
      expect(
        clearTeacherAtStart({ program: world.program, dataDir: world.dataDir })
      ).toBe(1)
      await vi.waitFor(() => expect(left.signalCode).toBe("SIGKILL"))
      expect(other.signalCode).toBeNull()
      expect(alive(other.pid!)).toBe(true)
      expect(existsSync(folder)).toBe(false)
    } finally {
      left.kill("SIGKILL")
      other.kill("SIGKILL")
    }
  })
})

describe("addresses of a search", () => {
  it("are read from the result's content, and another shape gives none", () => {
    const result = {
      results: [
        "words",
        { content: [{ title: "a", url: "https://a.test/" }, {}] },
      ],
    }
    expect(addressesOf(result)).toEqual(["https://a.test/"])
    expect(addressesOf({ results: "x" })).toEqual([])
    expect(addressesOf("Links: https://a.test/")).toEqual([])
  })
})
