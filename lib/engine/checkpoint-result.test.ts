import { describe, expect, it } from "vitest"

import {
  countWord,
  groupByLesson,
  laterLesson,
  nextLine,
} from "./checkpoint-result"

describe("laterLesson", () => {
  const lessons = ["a", "b", "c"]
  const of = new Map([
    ["k1", "a"],
    ["k2", "c"],
    ["k3", "b"],
  ])
  it("takes the later lesson of the concepts' lessons", () => {
    expect(laterLesson(lessons, of, ["k1", "k2"], "a")).toBe("c")
    expect(laterLesson(lessons, of, ["k2", "k1"], "a")).toBe("c")
    expect(laterLesson(lessons, of, ["k1", "k3"], "a")).toBe("b")
  })
  it("falls back to the filed lesson when no concept is known", () => {
    expect(laterLesson(lessons, of, ["zz"], "b")).toBe("b")
  })
})

describe("groupByLesson", () => {
  it("lists lessons in the module's order, wrong ones first, then in order asked", () => {
    const rows = [
      { id: 1, lessonId: "b", right: true },
      { id: 2, lessonId: "a", right: true },
      { id: 3, lessonId: "a", right: false },
      { id: 4, lessonId: "b", right: false },
      { id: 5, lessonId: "a", right: false },
    ]
    const g = groupByLesson(["a", "b", "c"], rows)
    expect(g.map((x) => x.lessonId)).toEqual(["a", "b"])
    expect(g[0]!.rows.map((r) => r.id)).toEqual([3, 5, 2])
    expect(g[1]!.rows.map((r) => r.id)).toEqual([4, 1])
    expect(g.map((x) => x.right)).toEqual([1, 1])
  })
})

describe("groupByLesson, another module", () => {
  it("leaves out rows of lessons the module does not have", () => {
    const rows = [
      { lessonId: "other", right: false },
      { lessonId: "b", right: true },
    ]
    const g = groupByLesson(["a", "b"], rows)
    expect(g.map((x) => x.lessonId)).toEqual(["b"])
    expect(g[0]!.rows).toHaveLength(1)
  })
})

describe("nextLine", () => {
  it("is absent when nothing was missed", () => {
    expect(nextLine(0)).toBeNull()
  })
  it("counts the misses in words", () => {
    expect(nextLine(3)).toBe(
      "The ideas behind the three you missed come back in your reviews."
    )
    expect(nextLine(1)).toContain("the one you missed")
    expect(countWord(11)).toBe("11")
  })
})
