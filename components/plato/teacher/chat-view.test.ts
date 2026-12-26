import { describe, expect, it } from "vitest"

import { words } from "@/lib/words"

import { clockIn, dayOf, failureLine } from "./chat-view"

const at = (iso: string) => Date.parse(iso)
const SHANGHAI = "Asia/Shanghai"

describe("times and days in the app's zone", () => {
  it("reads the clock of the zone, midnight as 00", () => {
    expect(clockIn(at("2026-12-24T16:05:00Z"), SHANGHAI)).toBe("00:05")
  })

  it.each([
    ["2026-12-24T16:01:00Z", "today"],
    ["2026-12-24T15:59:00Z", "yesterday"],
    ["2026-12-22T01:00:00Z", { month: 12, day: 22 }],
    ["2025-12-30T01:00:00Z", { year: 2025, month: 12, day: 30 }],
  ])("%s", (when, want) => {
    expect(
      dayOf(at(when as string), at("2026-12-25T02:00:00Z"), SHANGHAI)
    ).toEqual(want)
  })
})

describe("the error line", () => {
  const now = at("2026-12-24T02:00:00Z")
  const line = (failure: string, resetsAt: number | null = null) =>
    failureLine(words("en"), { failure, resetsAt }, now, SHANGHAI)

  it("gives only the time when usage returns today, else the day too", () => {
    expect(line("usage_limit", at("2026-12-24T08:00:00Z"))).toBe(
      "Usage limit reached. Resets at 16:00 · Try again"
    )
    expect(line("usage_limit", at("2026-12-28T08:00:00Z"))).toBe(
      "Usage limit reached. Resets Dec 28 at 16:00 · Try again"
    )
  })

  it("gives no time when none is known, or when it has passed", () => {
    const without = "Usage limit reached · Try again"
    expect(line("usage_limit")).toBe(without)
    expect(line("usage_limit", now - 1)).toBe(without)
  })
})
