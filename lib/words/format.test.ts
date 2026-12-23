import { describe, expect, it } from "vitest"

import { aboutEn, aboutZh } from "./format"
import { words } from "./index"

// v2.1 T003, D47: v2 stores a lesson's length as whole minutes from 1 to 240.
describe("lengths", () => {
  it.each([
    [1, "About 1 min", "约 1 分钟"],
    [14, "About 14 min", "约 14 分钟"],
    [15, "About 15 min", "约 15 分钟"],
    [59, "About 59 min", "约 59 分钟"],
    [60, "About 1 hr", "约 1 小时"],
    [61, "About 1 hr 1 min", "约 1 小时 1 分钟"],
    [90, "About 1 hr 30 min", "约 1 小时 30 分钟"],
    [119, "About 1 hr 59 min", "约 1 小时 59 分钟"],
    [120, "About 2 hr", "约 2 小时"],
    [240, "About 4 hr", "约 4 小时"],
  ])("%i minutes", (m, en, zh) => {
    expect(aboutEn(m)).toBe(en)
    expect(aboutZh(m)).toBe(zh)
    expect(words("en")["today.about"](m)).toBe(en)
    expect(words("zh")["today.about"](m)).toBe(zh)
  })

  it("is the same in the lesson line of a subject", () => {
    expect(words("zh")["subject.lessonLength"](3, 61)).toBe(
      "第 3 课 · 约 1 小时 1 分钟"
    )
    expect(words("en")["subject.lessonLength"](3, 240)).toBe(
      "Lesson 3 · About 4 hr"
    )
  })
})
