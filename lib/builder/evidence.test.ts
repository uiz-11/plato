import { describe, expect, it } from "vitest"

import { citedSources, hastText, passagesCiting, quoteFound } from "./evidence"

// Audit evidence helpers (tasks T006).

describe("citations", () => {
  const brief =
    "# T\n\nFirst. :cite[src-a]\n\nSecond. :cite[src-b, src-a]\n\nThird. :general[x]"
  it("lists cited sources in order of first use", () => {
    expect(citedSources(brief)).toEqual(["src-a", "src-b"])
  })

  it("finds the brief passages and YAML lines that cite a source", () => {
    expect(
      passagesCiting(brief, "why: |-\n  Matters. :cite[src-b]", "src-b")
    ).toEqual(["Second. :cite[src-b, src-a]", "Matters. :cite[src-b]"])
  })
})

describe("quoteFound", () => {
  it("matches verbatim text across case, spacing and typographic quotes", () => {
    const page = "The Moon’s pull   raises a bulge of water on the near side."
    expect(quoteFound("the moon's pull raises a bulge", page)).toBe(true)
    expect(quoteFound("the Sun's pull raises a bulge", page)).toBe(false)
    expect(quoteFound("Moon", page)).toBe(false) // too short to be evidence
  })
})

describe("hastText", () => {
  it("keeps visible text and block breaks, and math as TeX", () => {
    expect(
      hastText({
        type: "root",
        children: [
          {
            type: "element",
            tagName: "p",
            properties: {},
            children: [{ type: "text", value: "One" }],
          },
          {
            type: "element",
            tagName: "span",
            properties: { className: ["katex"] },
            children: [
              {
                type: "element",
                tagName: "annotation",
                properties: {},
                children: [{ type: "text", value: "x^2" }],
              },
              { type: "text", value: "x2 (visual)" },
            ],
          },
        ],
      })
    ).toBe("One$x^2$")
  })
})
