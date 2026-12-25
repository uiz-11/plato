import "server-only"

import { existsSync, statSync } from "node:fs"
import { dirname, isAbsolute, resolve } from "node:path"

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
 * Settings that work but are probably a mistake in production. The database
 * on a path that is not a mounted volume is lost when the container is
 * replaced (§12.2).
 */
export function startupWarnings(env: Env = process.env): string[] {
  if (env.NODE_ENV !== "production") return []
  // The service runs on the maintainer's own disk: nothing is lost when a
  // container is replaced, so these warnings would be false.
  if (env.PLATO_SERVICE === "1") return []
  let path: string
  let built: string
  try {
    path = resolve(dbPath(env))
    built = builtContentRoot(env)
  } catch {
    return [] // reported by startupProblems
  }
  const warnings: string[] = []
  const dir = dirname(path)
  if (!existsSync(dir) || !isMountPoint(dir))
    warnings.push(
      `PLATO_DB_PATH (${path}) is not on its own mounted volume, so it is lost when the container is replaced. Mount a persistent volume at ${dir}.`
    )
  // The courses Plato builds are lost the same way unless they are on a
  // mounted volume too. The default sits beside the database, so the warning
  // above covers it; a set PLATO_BUILT_DIR gets its own.
  if (env.PLATO_BUILT_DIR && deviceOf(built) === statSync("/").dev)
    warnings.push(
      `PLATO_BUILT_DIR (${built}) is not on a mounted volume, so the courses Plato builds are lost when the container is replaced. Leave it unset to keep them beside the database, or mount a persistent volume for it.`
    )
  // Likewise the ChatGPT sessions: without them every saved account shows
  // Not connected after a redeploy.
  let creds: string | null = null
  try {
    creds = env.PLATO_CREDENTIALS_DIR ? credentialsDir(env) : null
  } catch {
    // reported by startupProblems
  }
  if (creds) {
    if (deviceOf(creds) === statSync("/").dev)
      warnings.push(
        `PLATO_CREDENTIALS_DIR (${creds}) is not on a mounted volume, so ChatGPT sign-ins are lost when the container is replaced. Leave it unset to keep them beside the database, or mount a persistent volume for it.`
      )
  }
  return warnings
}

/** The device of `path`, or of the nearest folder above it that exists. */
function deviceOf(path: string): number {
  let d = path
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d)
  return statSync(d).dev
}

/** A directory on a different device from its parent is a mount point. */
function isMountPoint(dir: string): boolean {
  const parent = dirname(dir)
  if (parent === dir) return true // the root itself
  return statSync(dir).dev !== statSync(parent).dev
}

/**
 * Start-up check (instrumentation.ts). Reports every problem at once and
 * refuses to start rather than serving an open gate or failing every request.
 */
export function checkEnvOrExit(env: Env = process.env): void {
  for (const warning of startupWarnings(env))
    console.warn(`Warning: ${warning}`)
  const problems = startupProblems(env)
  if (!problems.length) return
  console.error(
    `Plato cannot start: the environment is invalid (§12.1).\n${problems
      .map((p) => `  - ${p}`)
      .join("\n")}`
  )
  process.exit(1)
}
