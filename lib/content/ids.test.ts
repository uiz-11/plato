import { describe, expect, it } from "vitest"

import { hasIdSuffix, idSlug, withIdSuffix } from "./ids"

describe("course id suffixes", () => {
  it.each([
    ["tides-7f3k", true],
    ["tides-0abc", true],
    ["tides-9zz9", true],
    ["tides", false],
    ["orwell-1984", false], // a natural number, not a suffix
    ["tides-abcd", false], // must start with a digit
    ["tides-7f3", false],
    ["tides-7f3kk", false],
    ["7f3k", false],
  ])("%s → %s", (id, expected) => {
    expect(hasIdSuffix(id)).toBe(expected)
  })

  it("appends a suffix it recognises, avoiding taken ids", () => {
    for (let i = 0; i < 200; i++)
      expect(hasIdSuffix(withIdSuffix("tides"))).toBe(true)
    let n = 0
    const draws = [
      1, 0, 1, 2, /* taken */ 2, 26, 27, 28 /* digits only */, 3, 3, 3, 3,
    ]
    const random = () => draws[n++]
    expect(withIdSuffix("tides", new Set(["tides-1abc"]), random)).toBe(
      "tides-3ddd"
    )
  })

  it("strips a suffix to recover the slug", () => {
    expect(idSlug("tides-7f3k")).toBe("tides")
    expect(idSlug("orwell-1984")).toBe("orwell-1984")
  })
})
