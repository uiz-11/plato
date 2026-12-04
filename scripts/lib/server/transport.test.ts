import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import { runServer, serverCommand, type Answer } from "./transport"

// The transport of `npm run server` (tasks T001; plan: Command and transport):
// the script's text runs through `bash -c`, locally or over SSH, and secrets
// travel only on stdin.

const script = readFileSync("scripts/server/plato.sh", "utf8")
/** plato.sh's helpers, without its commands, followed by `body`. */
const withHelpers = (body: string) => {
  const end = script.indexOf("case ${1:-}")
  if (end < 0) throw new Error("plato.sh's commands moved")
  return script.slice(0, end) + body
}
const secret = "s3cret-passcode-'quoted'-value"

afterEach(() => vi.unstubAllEnvs())

describe("serverCommand", () => {
  it("runs the script with bash here", () => {
    expect(serverCommand("echo hi", ["deploy", "abc1234"])).toEqual({
      command: "bash",
      args: ["-c", "echo hi", "plato", "deploy", "abc1234"],
    })
  })

  it("sends only a command over SSH", () => {
    const { command, args } = serverCommand("x", ["status"], "me@home")
    expect(command).toBe("ssh")
    expect(args).toEqual(["--", "me@home", "'bash' '-c' 'x' 'plato' 'status'"])
  })

  it("quotes the script so the remote shell runs it unchanged", () => {
    const text = `printf '%s|' "$0" "$@"; echo '$HOME \`x\` "q" \\'; echo "it's"`
    const remote = serverCommand(text, ["set", "time-zone"], "h").args.at(-1)!
    const out = spawnSync("sh", ["-c", remote], { encoding: "utf8" })
    expect(out.stdout).toBe('plato|set|time-zone|$HOME `x` "q" \\\nit\'s\n')
  })

  it("refuses arguments and hosts a shell or SSH would read as more", () => {
    expect(() => serverCommand("x", ["a b"])).toThrow(/plain argument/)
    expect(() => serverCommand("x", ["$(id)"])).toThrow(/plain argument/)
    expect(() => serverCommand("x", ["-x"])).toThrow(/plain argument/)
    expect(() => serverCommand("x", ["status"], "-oProxyCommand=x")).toThrow(
      /SSH destination/
    )
  })
})

describe("runServer", () => {
  const run = (body: string, answer: Answer) => {
    const lines: string[] = []
    const asked: string[] = []
    const result = runServer(withHelpers(body), ["status"], {
      answer: (name) => {
        asked.push(name)
        return answer(name)
      },
      print: (line) => lines.push(line),
    })
    return { result, lines, asked }
  }
  const asks = `ask passcode secret
ask time-zone zone
echo "Got a \${#secret}-character secret and time zone $zone."
`

  it("answers the script's questions on stdin and prints none of them", async () => {
    const { result, lines, asked } = run(asks, async (name) =>
      name === "passcode" ? secret : "Europe/Berlin"
    )
    expect(await result).toEqual({ reached: true, code: 0 })
    expect(asked).toEqual(["passcode", "time-zone"])
    expect(lines).toEqual([
      `Got a ${secret.length}-character secret and time zone Europe/Berlin.`,
    ])
  })

  it("ends without changes when this side closes stdin", async () => {
    const { result, lines, asked } = run(asks, async () => null)
    expect(await result).toEqual({ reached: true, code: 1 })
    expect(asked).toEqual(["passcode"])
    expect(lines).toEqual([])
  })

  it("refuses an answer of more than one line", async () => {
    const { result } = run(asks, async () => "a\nb")
    await expect(result).rejects.toThrow(/one line/)
  })

  it("never exits 255, which would read as SSH failing", async () => {
    const { result } = run("sh -c 'exit 255'", async () => null)
    expect(await result).toEqual({ reached: true, code: 1 })
  })

  it("checks the server's tools before anything else", async () => {
    // A PATH with bash but no docker, git or flock.
    const bin = mkdtempSync(join(tmpdir(), "plato-path-"))
    try {
      const bash = spawnSync("sh", ["-c", "command -v bash"], {
        encoding: "utf8",
      }).stdout.trim()
      symlinkSync(bash, join(bin, "bash"))
      vi.stubEnv("PATH", bin)
      const answer = vi.fn<Answer>()
      for (const args of [["status"], ["deploy"], ["set", "passcode"]])
        expect(
          await runServer(script, args, { answer, print: () => {} })
        ).toEqual({ reached: true, code: 1 })
      expect(answer).not.toHaveBeenCalled()
    } finally {
      rmSync(bin, { recursive: true, force: true })
    }
  })

  it("reports an unreachable server, which ran nothing", async () => {
    const answer = vi.fn<Answer>()
    const result = await runServer(script, ["status"], {
      host: "nobody@plato.invalid",
      answer,
      print: () => {},
    })
    expect(result).toEqual({ reached: false })
    expect(answer).not.toHaveBeenCalled()
  })
})
