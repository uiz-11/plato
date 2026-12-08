import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import {
  checkPlan,
  citedSources,
  hastText,
  loadDraft,
  passagesCiting,
  quoteFound,
} from "./evidence"
import { UNCONFIRMED } from "./passages"
import { Workspace } from "./workspace"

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

describe("blind solve hashes (D19)", () => {
  const id = "how-encryption-works"
  const lesson = `courses/${id}/lessons/hash-functions`

  /** The exercises whose hash an edit of `file` changes. */
  function changedBy(file: string, edit: (text: string) => string) {
    const dir = mkdtempSync(join(tmpdir(), "plato-hash-"))
    try {
      cpSync("e2e/fixtures/content", dir, { recursive: true })
      const ws = new Workspace(dir)
      const hashes = () =>
        new Map(
          checkPlan(ws, loadDraft(ws, id), () => "").solve.map((s) => [
            s.exercise,
            s.hash,
          ])
        )
      const before = hashes()
      const text = ws.read(file)
      const next = edit(text)
      expect(next).not.toBe(text)
      ws.write(file, next)
      return [...hashes()]
        .filter(([x, h]) => before.get(x) !== h)
        .map(([x]) => x)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  const firstCite = /:cite\[[^\]]*\]/

  it("keeps them through citation and label markup", () => {
    for (const edit of [
      (t: string) => t.replace(firstCite, ""),
      (t: string) => t.replace(firstCite, (c) => `${c}${UNCONFIRMED}`),
      (t: string) => t.replace(firstCite, (c) => `${c} ${c}`),
    ])
      expect(changedBy(`${lesson}.md`, edit)).toEqual([])
  })

  it("changes them with the brief's words", () => {
    expect(
      changedBy(`${lesson}.md`, (t) => `${t}\n:general[One more point.]\n`)
        .length
    ).toBeGreaterThan(1)
  })

  it("changes only the exercise whose key or option changes", () => {
    for (const [from, to] of [
      ["correct: e-one-way-recall-none", "correct: e-one-way-recall-all"],
      ["by reversing the hashes", "by undoing the hashes"],
      ["accepted: [one-way]", "accepted: [one-way, irreversible]"],
    ])
      expect(
        changedBy(`${lesson}.yaml`, (t) => t.replace(from, to)),
        from
      ).toHaveLength(1)
  })

  it("keeps them through a change the solver never sees", () => {
    expect(
      changedBy(`${lesson}.yaml`, (t) =>
        t.replace("make each guess expensive", "make guessing expensive")
      )
    ).toEqual([])
  })
})
