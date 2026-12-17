import { afterEach, describe, expect, it, vi } from "vitest"

import {
  clockFrozenAt,
  clockOffsetDays,
  freezeClock,
  DAY_MS,
  now,
  setClockOffsetDays,
  setClockOffsetMs,
  timeZone,
  today,
} from "./clock"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  const g = globalThis as {
    __platoClockOffsetMs?: number
    __platoClockFrozenAt?: number | null
  }
  delete g.__platoClockOffsetMs
  delete g.__platoClockFrozenAt
})

describe("clock", () => {
  it("returns the real time without test hooks", () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "")
    vi.useFakeTimers({ now: 1_000_000 })
    expect(now()).toBe(1_000_000)
    expect(() => setClockOffsetDays(1)).toThrow(/Test hooks/)
  })

  it("moves now() by the test offset", () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.useFakeTimers({ now: 1_000_000 })
    setClockOffsetDays(2)
    expect(now()).toBe(1_000_000 + 2 * DAY_MS)
    expect(clockOffsetDays()).toBe(2)
    // Setting replaces the offset rather than adding to it.
    setClockOffsetDays(1)
    expect(now()).toBe(1_000_000 + DAY_MS)
  })

  it("ignores a leftover offset once test hooks are off", () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.useFakeTimers({ now: 1_000_000 })
    setClockOffsetDays(3)
    vi.stubEnv("PLATO_TEST_HOOKS", "")
    expect(now()).toBe(1_000_000)
  })
})

describe("today", () => {
  it("is the learning day in PLATO_TIME_ZONE, starting at 04:00", () => {
    vi.stubEnv("PLATO_TIME_ZONE", "")
    expect(timeZone()).toBe("UTC")
    expect(today(Date.parse("2026-11-24T03:59:00Z"))).toBe("2026-11-23")
    expect(today(Date.parse("2026-11-24T04:00:00Z"))).toBe("2026-11-24")
    vi.stubEnv("PLATO_TIME_ZONE", "America/New_York")
    // 09:30 UTC is 04:30 in New York.
    expect(today(Date.parse("2026-11-24T09:30:00Z"))).toBe("2026-11-24")
    expect(today(Date.parse("2026-11-24T08:30:00Z"))).toBe("2026-11-23")
  })

  it("rejects an unknown time zone", () => {
    vi.stubEnv("PLATO_TIME_ZONE", "Mars/Olympus")
    expect(() => timeZone()).toThrow(/PLATO_TIME_ZONE/)
  })
})

describe("clock, v2 D11", () => {
  it("shifts by whole milliseconds and can stand still", () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.useFakeTimers({ now: 1_000_000 })
    setClockOffsetMs(250)
    expect(now()).toBe(1_000_250)
    freezeClock(5_000)
    vi.advanceTimersByTime(60_000)
    expect(now()).toBe(5_000)
    expect(clockFrozenAt()).toBe(5_000)
    freezeClock(null)
    expect(now()).toBe(1_060_000)
    // An offset, like a day count, ends a freeze.
    freezeClock(7)
    setClockOffsetMs(0)
    expect(now()).toBe(1_060_000)
  })

  it("ignores a freeze once test hooks are off and refuses to set one", () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    vi.useFakeTimers({ now: 1_000_000 })
    freezeClock(5_000)
    vi.stubEnv("PLATO_TEST_HOOKS", "")
    expect(now()).toBe(1_000_000)
    expect(clockFrozenAt()).toBeNull()
    expect(() => freezeClock(1)).toThrow(/Test hooks/)
    expect(() => setClockOffsetMs(1)).toThrow(/Test hooks/)
  })
})
