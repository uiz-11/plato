import { describe, expect, it } from "vitest"

import {
  labelUncertain,
  labelUncertainYaml,
  markUnresolved,
  UNCONFIRMED,
} from "./unresolved"

describe("labelUncertain", () => {
  it("labels the paragraph and list lines citing the source, once", () => {
    const md = [
      "# Title",
      "",
      "A claim. :cite[s1]",
      "",
      "- an item :cite[s2,s1]",
      "- another :cite[s2]",
      "",
      "| a | b :cite[s1] |",
      "::anchor{#x}",
    ].join("\n")
    const once = labelUncertain(md, "s1")
    expect(once.count).toBe(2)
    expect(once.md).toContain(`A claim. :cite[s1]${UNCONFIRMED}`)
    expect(once.md).toContain(`- an item :cite[s2,s1]${UNCONFIRMED}`)
    expect(once.md).toContain("- another :cite[s2]\n")
    expect(once.md).toContain("| a | b :cite[s1] |")
    expect(labelUncertain(once.md, "s1").md).toBe(once.md)
  })

  it("leaves fenced code alone", () => {
    const md = "```\nx :cite[s1]\n```\nText. :cite[s1]"
    expect(labelUncertain(md, "s1").md).toBe(
      `\`\`\`\nx :cite[s1]\n\`\`\`\nText. :cite[s1]${UNCONFIRMED}`
    )
  })

  it("counts nothing when the brief does not cite the source", () => {
    expect(labelUncertain("Text. :cite[s2]", "s1").count).toBe(0)
  })
})

describe("labelUncertainYaml", () => {
  it("labels the text fields citing the source, once", () => {
    const yaml =
      "id: l1\nwhyThisMatters: Because. :cite[s1]\nother: Text :cite[s2]\n"
    const once = labelUncertainYaml(yaml, "s1")
    expect(once.count).toBe(1)
    expect(once.yaml).toContain(`Because. :cite[s1]${UNCONFIRMED}`)
    expect(once.yaml).toContain("other: Text :cite[s2]\n")
    expect(labelUncertainYaml(once.yaml, "s1").yaml).toBe(once.yaml)
    expect(labelUncertainYaml(yaml, "s3")).toEqual({ yaml, count: 0 })
  })
})

describe("markUnresolved", () => {
  const yaml =
    "id: l1\nexercises:\n  - id: e1\n    type: mc\n  - id: e2\n    type: fill\n"

  it("marks only the named exercise", () => {
    expect(markUnresolved(yaml, "e2")).toBe(
      "id: l1\nexercises:\n  - id: e1\n    type: mc\n  - id: e2\n    type: fill\n    unresolved: true\n"
    )
  })

  it("is null for an unknown exercise", () => {
    expect(markUnresolved(yaml, "e3")).toBeNull()
  })
})
