import { describe, expect, it } from "vitest"

import { keepTutorLines } from "./memory-lines"
import { MEMORY_LIMIT, countText, storedText } from "./text-count"

// The count of D53 and the tutor's lines of D58 (v2 T009).

describe("countText", () => {
  const unit: Record<string, string> = {
    ascii: "a",
    "a Chinese character": "懂",
    "a character outside the BMP": "𠮷",
    "a line break": "\n",
    "a CRLF": "\r\n",
    "a lone CR": "\r",
  }
  for (const [name, ch] of Object.entries(unit)) {
    it(`counts ${name} as one, at the limit and one over`, () => {
      expect(countText(ch.repeat(MEMORY_LIMIT))).toBe(2000)
      expect(countText(ch.repeat(MEMORY_LIMIT + 1))).toBe(2001)
    })
  }
  it("counts an emoji made of several code points as several", () => {
    expect(countText("👨‍👩‍👧")).toBe(5)
    expect(countText("😀")).toBe(1)
  })
  it("counts 𠮷 or an emoji as the last character, at 2,000 and 2,001", () => {
    for (const last of ["𠮷", "😀"]) {
      expect(countText("a".repeat(1999) + last)).toBe(2000)
      expect(countText("a".repeat(2000) + last)).toBe(2001)
    }
  })
  it("counts a lone surrogate as one and the empty text as none", () => {
    expect(countText("\ud800")).toBe(1)
    expect(countText("")).toBe(0)
  })
  it("counts a mix: 懂, a CRLF, 𠮷 and a letter are four", () => {
    expect(countText("懂\r\n𠮷a")).toBe(4)
  })
  it("stores every line break as \\n, so the stored text counts as it was counted", () => {
    const text = "a\r\nb\rc\nd"
    expect(storedText(text)).toBe("a\nb\nc\nd")
    expect(countText(storedText(text))).toBe(countText(text))
  })
})

describe("keepTutorLines", () => {
  it("keeps the lines still whole in the text, in their order", () => {
    expect(keepTutorLines(["a", "b", "c"], "x\nc\na")).toEqual(["a", "c"])
  })
  it("drops a line the learner changed or removed", () => {
    expect(keepTutorLines(["Likes tea"], "Likes tea.")).toEqual([])
    expect(keepTutorLines(["Likes tea"], "")).toEqual([])
  })
  it("matches each line of the text to one entry at most (D100)", () => {
    expect(keepTutorLines(["a", "a", "b"], "a\nb")).toEqual(["a", "b"])
    expect(keepTutorLines(["a", "a"], "a\nx\na")).toEqual(["a", "a"])
  })
  it("keeps no blank entry, as a blank line is nothing (D100)", () => {
    expect(keepTutorLines(["", "a"], "\na\n")).toEqual(["a"])
  })
  it("keeps nothing for no lines", () => {
    expect(keepTutorLines([], "x")).toEqual([])
  })
})
