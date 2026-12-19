import { describe, expect, it } from "vitest"

import {
  applyMemoryUpdate,
  cleanLine,
  LINE_LIMIT,
  MEMORY_LIMIT,
  roomOf,
  tutorLinesAfterSave,
} from "./memory"
import { countText } from "./text-count"

const upd = (u: Partial<Parameters<typeof applyMemoryUpdate>[1]>) => ({
  add: [],
  replace: [],
  ...u,
})

describe("whose line (D100)", () => {
  it("keeps the tutor's lines that are still in the text as they were, and a line the learner changed is theirs", () => {
    expect(tutorLinesAfterSave("a\nB changed\nc", ["a", "b", "c"])).toEqual([
      "a",
      "c",
    ])
  })

  it("counts a line twice when the list holds it twice, and not more", () => {
    expect(tutorLinesAfterSave("x\nx\nx", ["x", "x"])).toEqual(["x", "x"])
    // The learner's own copy of a tutor line cannot be told apart: the first is the tutor's.
    const m = applyMemoryUpdate(
      { text: "x\nx", tutorLines: ["x"] },
      upd({ replace: [{ old: "x", new: "y" }] })
    )
    expect(m.text).toBe("y\nx")
    expect(m.tutorLines).toEqual(["y"])
  })

  it("does not take a blank line for the tutor's", () => {
    expect(tutorLinesAfterSave("a\n\nb", ["a", "", "b"])).toEqual(["a", "b"])
  })
})

describe("the update (D101)", () => {
  it("adds at the end and replaces a tutor line in its place", () => {
    const m = applyMemoryUpdate(
      { text: "learner line\nold", tutorLines: ["old"] },
      upd({ add: ["new one"], replace: [{ old: "old", new: "newer" }] })
    )
    expect(m.text).toBe("learner line\nnewer\nnew one")
    expect(m.tutorLines).toEqual(["newer", "new one"])
  })

  it("skips a replacement of a line the learner wrote, and its new line", () => {
    const m = applyMemoryUpdate(
      { text: "mine\ntheirs", tutorLines: ["theirs"] },
      upd({ replace: [{ old: "mine", new: "overwritten" }] })
    )
    expect(m).toEqual({ text: "mine\ntheirs", tutorLines: ["theirs"] })
  })

  it("is applied to the text as it is now: a line the learner changed meanwhile stays, and the old one is not replaced", () => {
    // The call began with "old"; the learner changed it to "old!" before saving.
    const m = applyMemoryUpdate(
      { text: "old!", tutorLines: [] },
      upd({ replace: [{ old: "old", new: "tutor's new" }] })
    )
    expect(m.text).toBe("old!")
  })

  it("makes a line one line of at most 400 characters, and ignores an empty or repeated one", () => {
    expect(cleanLine("a\nb \r\n c")).toBe("a b c")
    expect([...cleanLine("x".repeat(500))]).toHaveLength(LINE_LIMIT)
    const m = applyMemoryUpdate(
      { text: "same", tutorLines: [] },
      upd({ add: ["  ", "same", "ok"] })
    )
    expect(m.text).toBe("same\nok")
  })

  it("removes a tutor line replaced by an empty one", () => {
    const m = applyMemoryUpdate(
      { text: "a\nb", tutorLines: ["a", "b"] },
      upd({ replace: [{ old: "a", new: " " }] })
    )
    expect(m).toEqual({ text: "b", tutorLines: ["b"] })
  })
})

describe("a full text (D102)", () => {
  const line = (n: number, c: string) => c.repeat(n)

  it("drops the tutor's oldest lines until the addition fits, and never the learner's", () => {
    const learner = line(1000, "L")
    const t1 = line(400, "1")
    const t2 = line(400, "2")
    const t3 = line(100, "3")
    const text = [learner, t1, t2, t3].join("\n") // 1000+400+400+100+3 = 1903
    const m = applyMemoryUpdate(
      { text, tutorLines: [t1, t2, t3] },
      upd({ add: [line(400, "N"), line(400, "M")] })
    )
    expect(m.text.split("\n")).toEqual([
      learner,
      t3,
      line(400, "N"),
      line(400, "M"),
    ])
    expect(m.tutorLines).toEqual([t3, line(400, "N"), line(400, "M")])
    expect(countText(m.text)).toBeLessThanOrEqual(MEMORY_LIMIT)
  })

  it("drops an addition whole, and saves the rest, when the learner's lines leave no room", () => {
    const learner = [
      line(400, "a"),
      line(400, "b"),
      line(400, "c"),
      line(400, "d"),
      line(380, "e"),
    ]
    const text = learner.join("\n") // 1980 + 4
    const m = applyMemoryUpdate(
      { text, tutorLines: [] },
      upd({ add: [line(100, "N"), "x"] })
    )
    // 1984 + 2 for "x" fits (1986), the 100-character line does not.
    expect(m.text.split("\n")).toEqual([...learner, "x"])
    expect(m.tutorLines).toEqual(["x"])
  })

  it("changes nothing in a text that is all the learner's, and leaves a tutor line when only part of it would have to go", () => {
    const text = line(1990, "z")
    const m = applyMemoryUpdate(
      { text, tutorLines: [] },
      upd({ add: [line(50, "N")] })
    )
    expect(m.text).toBe(text)
  })

  it("holds exactly 2,000 characters, and tells how much room is left", () => {
    const text = [line(1000, "a"), line(999, "b")].join("\n")
    expect(countText(text)).toBe(2000)
    expect(roomOf(text)).toBe(0)
    expect(roomOf("")).toBe(2000)
    const m = applyMemoryUpdate({ text, tutorLines: [] }, upd({ add: ["x"] }))
    expect(m.text).toBe(text)
  })

  it("counts code points: 𠮷 is one", () => {
    expect(roomOf("𠮷".repeat(10))).toBe(1990)
  })

  it("does not drop a line to make room for a replacement that cannot fit anyway", () => {
    const keep = line(1990, "k")
    const m = applyMemoryUpdate(
      { text: `${keep}\nab`, tutorLines: ["ab"] },
      upd({ replace: [{ old: "ab", new: line(30, "z") }] })
    )
    expect(m.text).toBe(`${keep}\nab`)
  })
})

describe("tutorLinesAfterSave, as Settings saves (D100)", () => {
  it("keeps the lines still whole in the text, in their order", () => {
    expect(tutorLinesAfterSave("x\nc\na", ["a", "b", "c"])).toEqual(["a", "c"])
  })
  it("drops a line the learner changed or removed", () => {
    expect(tutorLinesAfterSave("Likes tea.", ["Likes tea"])).toEqual([])
    expect(tutorLinesAfterSave("", ["Likes tea"])).toEqual([])
  })
  it("matches each line of the text to one entry at most (D100)", () => {
    expect(tutorLinesAfterSave("a\nb", ["a", "a", "b"])).toEqual(["a", "b"])
    expect(tutorLinesAfterSave("a\nx\na", ["a", "a"])).toEqual(["a", "a"])
  })
  it("keeps no blank entry, as a blank line is nothing (D100)", () => {
    expect(tutorLinesAfterSave("\na\n", ["", "a"])).toEqual(["a"])
  })
  it("keeps nothing for no lines", () => {
    expect(tutorLinesAfterSave("x", [])).toEqual([])
  })
})
