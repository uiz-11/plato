import { describe, expect, it } from "vitest"

import { withSpoken } from "./spoken"

// v3.1 FR-002, SC-001; D45.
describe("withSpoken", () => {
  it.each([
    ["Two ideas.", "One is", "Two ideas. One is"],
    ["Two ideas.", "第一个", "Two ideas.第一个"],
    ["", "One is", "One is"],
    ["Two ideas. ", "One is", "Two ideas. One is"],
    ["Two ideas.\n", "One is", "Two ideas.\nOne is"],
    ["两个想法", "One is", "两个想法One is"],
    ["两个想法。", "One is", "两个想法。One is"],
    ["两个想法，", "tokio", "两个想法，tokio"],
    ["Is it", "（对）", "Is it（对）"],
    // Quotation marks are written with both languages.
    ["“Two ideas.”", "One is", "“Two ideas.” One is"],
    ["他说“好”", "One is", "他说“好”One is"],
    ["Two ideas.", "“好”", "Two ideas.“好”"],
    ["Two ideas.", "“Good”", "Two ideas. “Good”"],
  ])("%j and %j", (text, spoken, both) => {
    expect(withSpoken(text, spoken)).toBe(both)
  })

  it("cuts at what a message holds", () => {
    expect(withSpoken("a".repeat(9_999), "bcd")).toBe("a".repeat(9_999) + " ")
    expect(withSpoken("好".repeat(9_998), "bcd")).toHaveLength(10_000)
  })
})
