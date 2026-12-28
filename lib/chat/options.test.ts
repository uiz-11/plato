import { describe, expect, it } from "vitest"

import { checkOptions, foldsOf } from "./options"

// SC-001's lists.
const chinese = (n: number) => "汉".repeat(n)
const mixed = `${chinese(10)}${"a".repeat(18)}🙂`

describe("options (v3.2 SC-001)", () => {
  it("takes 2, 3 and 4", () => {
    for (const n of [2, 3, 4]) {
      const given = ["a", "b", "c", "d"].slice(0, n)
      expect(checkOptions(given)).toEqual({ ok: true, options: given })
    }
  })

  it("takes options of exactly 40 wide, and two that differ in capitals", () => {
    for (const option of [chinese(20), "W".repeat(40), mixed])
      expect(checkOptions([option, "b"]), option).toMatchObject({ ok: true })
    expect(checkOptions(["String", "string"])).toMatchObject({ ok: true })
  })

  it("removes the spaces at the start and the end", () => {
    expect(checkOptions(["  a b ", `\u3000${"W".repeat(40)}\n`])).toEqual({
      ok: true,
      options: ["a b", "W".repeat(40)],
    })
  })

  it.each([
    ["1 option", ["a"], "not 1"],
    ["5 options", ["a", "b", "c", "d", "e"], "not 5"],
    ["an empty one", ["a", ""], "Option 2 is empty"],
    ["one of only spaces", ["a", "   "], "Option 2 is empty"],
    ["one nobody would see", ["a", "\u200b"], "Option 2 is empty"],
    ["a line break", ["a\nb", "c"], "Option 1 has a line break"],
    ["a line separator", ["a\u2028b", "c"], "Option 1 has a line break"],
    ["21 Chinese characters", [chinese(21), "b"], "is 42 wide"],
    ["41 letters", ["a".repeat(41), "b"], "is 41 wide"],
    ["the mixed one and a letter", [`${mixed}a`, "b"], "is 41 wide"],
    ["two the same", ["a", "a"], "Options 1 and 2 are the same"],
    ["a space apart", ["b", "a", "a "], "Options 2 and 3 are the same"],
    ["Not sure", ["a", "Not sure"], "Plato adds itself"],
    ["not sure", ["a", "not sure"], "Plato adds itself"],
    ["Not sure and a space", ["a", "Not sure "], "Plato adds itself"],
    ["不确定", ["a", "不确定"], "Plato adds itself"],
  ])("refuses %s, saying what to change", (_, given, words) => {
    expect(checkOptions(given)).toEqual({
      ok: false,
      reason: expect.stringContaining(words),
    })
  })
})

describe("how answered options are folded (v3.2 FR-003)", () => {
  const options = { id: 2, who: "teacher" as const, kind: "options" }
  const learner = (id: number, option?: object) => ({
    id,
    who: "learner" as const,
    kind: "text",
    text: `m${id}`,
    ...(option ? { option } : {}),
  })

  it("is open while no learner's message follows", () => {
    expect(foldsOf([learner(1), options]).get(2)).toBeNull()
  })

  it("marks what the first message after them pressed, and only that one", () => {
    expect(
      foldsOf([
        options,
        learner(3, { entry: 2, index: 1 }),
        learner(4, { entry: 2, index: 0 }),
      ]).get(2)
    ).toEqual({ pressed: 1, said: "m3" })
    expect(
      foldsOf([options, learner(3, { entry: 2, index: null })]).get(2)
    ).toEqual({ pressed: null, said: "m3" })
  })

  it("marks none after a typed answer", () => {
    expect(
      foldsOf([options, learner(3), learner(4, { entry: 2, index: 0 })]).get(2)
    ).toEqual({})
  })
})
