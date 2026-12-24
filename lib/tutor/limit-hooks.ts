// The two test hooks of a turn's steps (v2.4 plan: Room in the input, Bounds;
// decisions D13). No imports, so start-up can check them.

type Env = Record<string, string | undefined>

const VALUE = /^[1-9]\d{0,8}$/

function read(name: string, env: Env): number | null {
  const v = env[name]
  return env.PLATO_TEST_HOOKS === "1" && v !== undefined && VALUE.test(v)
    ? Number(v)
    : null
}

function problem(name: string, env: Env): string | null {
  const v = env[name]
  if (v === undefined || v === "") return null
  if (env.PLATO_TEST_HOOKS !== "1")
    return `${name} is set without PLATO_TEST_HOOKS=1. It is for tests only; unset it.`
  if (!VALUE.test(v))
    return `${name} must be a whole number of tokens, got "${v}"`
  return null
}

/** Under test hooks, a smaller input limit for a step; else null. */
export const inputLimit = (env: Env = process.env) =>
  read("PLATO_TUTOR_INPUT_LIMIT", env)
export const inputLimitProblem = (env: Env = process.env) =>
  problem("PLATO_TUTOR_INPUT_LIMIT", env)

/** Under test hooks, the most input tokens a lesson may send; else null. */
export const usageCap = (env: Env = process.env) =>
  read("PLATO_TUTOR_USAGE_CAP", env)
export const usageCapProblem = (env: Env = process.env) =>
  problem("PLATO_TUTOR_USAGE_CAP", env)
