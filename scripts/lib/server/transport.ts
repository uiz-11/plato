// Running `scripts/server/plato.sh` for `npm run server` (docs/v1.2/plan.md:
// Command and transport). The script's text goes to `bash -c`, locally or
// through `ssh`, so nothing is copied to the server (FR-002). Arguments are
// fixed words; secrets and answers go on stdin when the script asks.

import { spawn } from "node:child_process"
import { createInterface } from "node:readline"

import { sshArgs } from "../ssh"

/** The line to send for `plato:ask <name>`, or null to close stdin. */
export type Answer = (name: string) => Promise<string | null>

export type ServerResult =
  /** The script ran; `code` is its exit status. */
  | { reached: true; code: number }
  /** SSH could not run it: the server is unreachable or refused the login. */
  | { reached: false }

const ASK = /^plato:ask ([a-z-]+)$/
/** Words the operator side may pass as arguments, so none needs escaping. */
const WORD = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

/** Single-quotes `s` for a POSIX shell, as the server login's shell must be. */
function quote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/** The command that runs `script` with `args`, here or on `host`. */
export function serverCommand(
  script: string,
  args: string[],
  host?: string
): { command: string; args: string[] } {
  for (const a of args)
    if (!WORD.test(a)) throw new Error(`Not a plain argument: "${a}"`)
  const bash = ["bash", "-c", script, "plato", ...args]
  return host === undefined
    ? { command: "bash", args: bash.slice(1) }
    : { command: "ssh", args: sshArgs(host, bash.map(quote).join(" ")) }
}

/**
 * Runs the script, prints its output except its questions, and answers those
 * through `answer`. Answers are never printed or passed as arguments.
 */
export function runServer(
  script: string,
  args: string[],
  opts: { host?: string; answer: Answer; print?: (line: string) => void }
): Promise<ServerResult> {
  const { command, args: argv } = serverCommand(script, args, opts.host)
  const print = opts.print ?? ((line) => console.log(line))
  return new Promise((resolve, reject) => {
    // stderr stays on the terminal, for SSH's prompts and the script's errors.
    const child = spawn(command, argv, { stdio: ["pipe", "pipe", "inherit"] })
    // The script may exit before reading everything sent.
    child.stdin.on("error", () => {})
    let asking = Promise.resolve()
    createInterface({ input: child.stdout }).on("line", (line) => {
      const name = ASK.exec(line)?.[1]
      if (!name) return print(line)
      asking = asking
        .then(() => opts.answer(name))
        .then((value) => {
          if (value === null) return void child.stdin.end()
          if (/[\r\n]/.test(value))
            throw new Error(`The ${name} answer must be one line`)
          child.stdin.write(`${value}\n`)
        })
        .catch((error: unknown) => {
          child.stdin.end()
          reject(error)
        })
    })
    child.on("error", reject)
    child.on("close", (code) => {
      if (code === 255 && command === "ssh") resolve({ reached: false })
      else resolve({ reached: true, code: code ?? 1 })
    })
  })
}
