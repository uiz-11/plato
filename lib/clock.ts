import "server-only"

import { DEFAULT_TIME_ZONE } from "./engine/constants"
import { isValidTimeZone, learningDay } from "./engine/day"
import type { Day } from "./engine/types"
import { testHooksEnabled } from "./test-hooks"

export const DAY_MS = 24 * 60 * 60 * 1000

// Kept on globalThis so every route bundle in the process sees the same offset.
const g = globalThis as {
  __platoClockOffsetMs?: number
  __platoClockFrozenAt?: number | null
}

/**
 * The current time in epoch milliseconds. All server code reads time here and
 * passes it to the engine (§1). With test hooks on, a test can shift it.
 */
export function now(): number {
  if (!testHooksEnabled()) return Date.now()
  // A frozen clock stands still at the time a test chose (v2 D11).
  if (typeof g.__platoClockFrozenAt === "number") return g.__platoClockFrozenAt
  return Date.now() + (g.__platoClockOffsetMs ?? 0)
}

/** Sets the test offset, in days from the real clock (`POST /api/test/clock`). */
export function setClockOffsetDays(days: number): void {
  if (!testHooksEnabled()) throw new Error("Test hooks are off")
  g.__platoClockOffsetMs = days * DAY_MS
  g.__platoClockFrozenAt = null
}

/** Sets the test offset in whole milliseconds and lets the clock run (v2 D11). */
export function setClockOffsetMs(ms: number): void {
  if (!testHooksEnabled()) throw new Error("Test hooks are off")
  g.__platoClockOffsetMs = ms
  g.__platoClockFrozenAt = null
}

/** Stands still at `at` (epoch ms), or runs again with `null`. */
export function freezeClock(at: number | null): void {
  if (!testHooksEnabled()) throw new Error("Test hooks are off")
  g.__platoClockFrozenAt = at
}

export function clockFrozenAt(): number | null {
  return testHooksEnabled() ? (g.__platoClockFrozenAt ?? null) : null
}

export function clockOffsetDays(): number {
  return (g.__platoClockOffsetMs ?? 0) / DAY_MS
}

/** `PLATO_TIME_ZONE`, an IANA name, defaulting to UTC (§7.1). */
export function timeZone(
  env: Record<string, string | undefined> = process.env
): string {
  const tz = env.PLATO_TIME_ZONE || DEFAULT_TIME_ZONE
  if (!isValidTimeZone(tz))
    throw new Error(`PLATO_TIME_ZONE is not a known time zone: "${tz}"`)
  return tz
}

/** The learning day that contains `at` (default `now()`), in `PLATO_TIME_ZONE`. */
export function today(at: number = now()): Day {
  return learningDay(at, timeZone())
}
