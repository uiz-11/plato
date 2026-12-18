// How long a tutor call may send nothing (v2 D8). No imports, so start-up
// can check its setting.

/** A call that has sent nothing for this long has failed (D8). */
export const SILENCE_MS = 90_000

/** The silence limit; under test hooks `PLATO_TUTOR_SILENCE_MS` replaces it (D8). */
export function silenceMs(
  env: Record<string, string | undefined> = process.env
): number {
  const v = Number(env.PLATO_TUTOR_SILENCE_MS)
  return env.PLATO_TEST_HOOKS === "1" && Number.isSafeInteger(v) && v > 0
    ? v
    : SILENCE_MS
}

/** A start-up problem with `PLATO_TUTOR_SILENCE_MS` (README; D8), or null. */
export function silenceProblem(
  env: Record<string, string | undefined> = process.env
): string | null {
  const v = env.PLATO_TUTOR_SILENCE_MS
  if (v === undefined || v === "") return null
  if (env.PLATO_TEST_HOOKS !== "1")
    return "PLATO_TUTOR_SILENCE_MS is set without PLATO_TEST_HOOKS=1. It is for tests only; unset it."
  if (!/^[1-9]\d{0,8}$/.test(v))
    return `PLATO_TUTOR_SILENCE_MS must be a whole number of milliseconds, got "${v}"`
  return null
}
