import { describe, expect, it } from "vitest"

import { dayEn, dayZh } from "@/lib/words/format"

import { titleOf, whenOf } from "./when"

// v2.1 T002, D26: the notes list gets a value, not words, and the words come
// from the list; the day is the learning day (it starts at 04:00 UTC here).
const at = (s: string) => Date.parse(s)

describe("whenOf", () => {
  it.each([
    ["2026-12-18T12:00:00Z", "2026-12-18T20:00:00Z", "today"],
    ["2026-12-17T12:00:00Z", "2026-12-18T12:00:00Z", "yesterday"],
    ["2026-12-03T12:00:00Z", "2026-12-18T12:00:00Z", { month: 12, day: 3 }],
    [
      "2025-12-03T12:00:00Z",
      "2026-12-18T12:00:00Z",
      { year: 2025, month: 12, day: 3 },
    ],
    // Dec 31 seen on Jan 1: yesterday, though the year turned.
    ["2025-12-31T12:00:00Z", "2026-01-01T12:00:00Z", "yesterday"],
    // Dec 30 seen on Jan 2: a date, with the year it was.
    [
      "2025-12-30T12:00:00Z",
      "2026-01-02T12:00:00Z",
      { year: 2025, month: 12, day: 30 },
    ],
    // 02:00 on Jan 1 still belongs to Dec 31's learning day.
    ["2025-12-30T12:00:00Z", "2026-01-01T02:00:00Z", "yesterday"],
    // And a lesson at 02:00 on Jan 1 is Dec 31's: on Jan 1 noon it is yesterday.
    ["2026-01-01T02:00:00Z", "2026-01-01T12:00:00Z", "yesterday"],
  ] as const)("ended %s, seen %s", (ended, seen, want) => {
    expect(whenOf(at(ended), at(seen))).toEqual(want)
  })

  it("is the words the wireframes have, in both languages", () => {
    const w = whenOf(at("2025-12-30T12:00:00Z"), at("2026-01-02T12:00:00Z"))
    expect(dayEn(w)).toBe("Dec 30, 2025")
    expect(dayZh(w)).toBe("2025 年 12 月 30 日")
  })
})

describe("titleOf", () => {
  it.each([
    [null, null],
    ["", null],
    ["   ", null],
    ["\n\t", null],
    ["Sidecars", "Sidecars"],
    [" Sidecars ", " Sidecars "],
  ])("%j is %j", (title, want) => {
    expect(titleOf(title)).toBe(want)
  })
})
