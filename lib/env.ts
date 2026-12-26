import "server-only"

import { isAbsolute } from "node:path"

import { readAuthConfig } from "./auth/config"
import { credentialsDir } from "./chatgpt/credentials"
import { providerProblem } from "./chatgpt/provider"
import { TEACHER_NAME } from "./teacher/profile"
import { inputLimitProblem, usageCapProblem } from "./tutor/limit-hooks"
import { silenceProblem } from "./tutor/silence"
import { timeZone } from "./clock"
import { builtContentRoot } from "./db/files"
import { dbPath } from "./db/client"
import { checkMs } from "./db/daily-backup"

type Env = Record<string, string | undefined>

/**
 * Everything in the environment (§12.1) that would stop the server from
 * working, as one message each. Empty when the server can start.
 */
export function startupProblems(env: Env = process.env): string[] {
  const problems: string[] = []
  const check = (fn: () => unknown) => {
    try {
      fn()
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  check(() => readAuthConfig(env))
  check(() => timeZone(env))
  check(() => dbPath(env))
  check(() => builtContentRoot(env))
  check(() => credentialsDir(env))
  // The fake ChatGPT provider is for tests only (tasks T003).
  const provider = providerProblem(env)
  if (provider) problems.push(provider)
  const silence = silenceProblem(env)
  if (silence) problems.push(silence)
  for (const hook of [inputLimitProblem(env), usageCapProblem(env)])
    if (hook) problems.push(hook)
  for (const problem of teacherProblems(env)) problems.push(problem)
  const service = serviceProblem(env)
  if (service) problems.push(service)
  check(() => checkMs(env))
  return problems
}

/**
 * `PLATO_TEACHER` and `PLATO_CLAUDE` may be unset: Plato starts, and a message
 * gets no answer. A set value has its form (v3 T001 D15).
 */
export function teacherProblems(env: Env = process.env): string[] {
  const problems: string[] = []
  const name = env.PLATO_TEACHER
  if (name && !TEACHER_NAME.test(name))
    problems.push(
      `PLATO_TEACHER must be an agent's name of small letters, digits, "_" and "-", got "${name}".`
    )
  const program = env.PLATO_CLAUDE
  if (program && !isAbsolute(program))
    problems.push(`PLATO_CLAUDE must be a full path, got "${program}".`)
  return problems
}

/**
 * `PLATO_SERVICE` is `1` or unset. With `1` the server runs as the always-on
 * service on the maintainer's own computer, which listens on 127.0.0.1 only.
 */
export function serviceProblem(env: Env = process.env): string | null {
  const value = env.PLATO_SERVICE
  if (value === undefined || value === "") return null
  if (value !== "1") return `PLATO_SERVICE must be 1 or unset, got "${value}".`
  if (env.HOSTNAME !== "127.0.0.1")
    return `PLATO_SERVICE=1 needs HOSTNAME=127.0.0.1, so the service is not reachable on the network (got ${env.HOSTNAME ? `"${env.HOSTNAME}"` : "nothing"}).`
  return null
}

/**
 * Start-up check (instrumentation.ts). Reports every problem at once and
 * refuses to start rather than serving an open gate or failing every request.
 */
export function checkEnvOrExit(env: Env = process.env): void {
  const problems = startupProblems(env)
  if (!problems.length) return
  console.error(
    `Plato cannot start: the environment is invalid (§12.1).\n${problems
      .map((p) => `  - ${p}`)
      .join("\n")}`
  )
  process.exit(1)
}
