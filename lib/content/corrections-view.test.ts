// applyCorrections (v1.5 T003, D21–D26): the underline and the box of each
// correction in a brief rendered by the real pipeline.

import type { Element, Root, RootContent } from "hast"
import { describe, expect, it } from "vitest"

import {
  applyCorrections,
  BOX,
  MARK,
  type ViewCorrection,
} from "./corrections-view"
import { renderBrief } from "./render"

const MD = [
  "# A heading with _emphasis_ here",
  "",
  "A paragraph with _plaintext_, **bold**, a [link here](https://e.com) and $x^2$ math :cite[src-a]. Then more text.",
  "",
  "- a list item with _em_ inside :cite[src-a]",
  "- second item :cite[src-a]",
  "",
  "> a quote line :cite[src-a]",
  "",
  "```js",
  "const a = 1",
  "```",
  "",
  "$$",
  "x = y",
  "$$",
  "",
  "| h1 | h2 |",
  "| --- | --- |",
  "| cell _one_ | cell two |",
  "",
  "Last paragraph, the end.",
  "",
].join("\n")

const tree = () =>
  renderBrief(MD, { sourceNumbers: new Map([["src-a", 1]]) }) as Root

const right = (text: string): Root => ({
  type: "root",
  children: [{ type: "text", value: text }],
})

const corr = (id: string, passage: string, to = ""): ViewCorrection => {
  const start = MD.indexOf(passage)
  expect(start, passage).toBeGreaterThanOrEqual(0)
  expect(MD.indexOf(passage, start + 1), `${passage} once`).toBe(-1)
  return {
    id,
    start,
    end: start + passage.length,
    right: right(to || `Right ${id}.`),
    number: 1,
  }
}

const text = (n: RootContent | Root): string =>
  n.type === "text"
    ? n.value
    : "children" in n
      ? (n.children as RootContent[]).map(text).join("")
      : ""

/** Every element with this tag, in document order. */
function find(n: Root | Element, tag: string, out: Element[] = []): Element[] {
  for (const c of n.children as RootContent[])
    if (c.type === "element") {
      if (c.tagName === tag) out.push(c)
      find(c, tag, out)
    }
  return out
}

/** The text a correction underlines, joined. */
const underlined = (t: Root, id: string) =>
  find(t, MARK)
    .filter((m) => m.properties.dataCorrection === id)
    .map(text)
    .join("")

/** The element before each box, by id. */
function before(t: Root): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (p: Root | Element) => {
    const kids = p.children as RootContent[]
    kids.forEach((k, i) => {
      if (k.type !== "element") return
      const box = k.tagName === BOX ? k : find(k, BOX)[0]
      if (
        k.tagName === BOX ||
        (k.tagName === "li" && box && k.properties.className)
      )
        out[String(box!.properties.dataId)] = describe_(
          kids[i - 1] ?? kids[i - 2]
        )
      else walk(k)
    })
  }
  walk(t)
  return out
}
const describe_ = (n: RootContent | undefined): string =>
  n && n.type === "element"
    ? `${n.tagName}:${text(n).trim().slice(0, 24)}`
    : "none"

describe("underlining a passage (D23)", () => {
  it("underlines exactly the passage in a paragraph, across emphasis, a link and inline math", () => {
    const passage =
      "with _plaintext_, **bold**, a [link here](https://e.com) and $x^2$ math"
    const t = applyCorrections(tree(), MD, [corr("c1", passage)])
    // The words as rendered, markup gone; the chips and the math's text are not words.
    expect(underlined(t, "c1")).toContain("plaintext, bold, a link here and")
    expect(underlined(t, "c1")).toContain("math")
    expect(underlined(t, "c1").startsWith("plaintext")).toBe(false) // starts with "with "
  })

  it("underlines the part of a sentence and not the rest of it", () => {
    const t = applyCorrections(tree(), MD, [corr("c1", "Then more text.")])
    expect(underlined(t, "c1")).toBe("Then more text.")
  })

  it("underlines in a heading, a list item, a table cell and a quote", () => {
    const t = applyCorrections(tree(), MD, [
      corr("h", "A heading with"),
      corr("l", "second item "),
      corr("q", "a quote line"),
      corr("c", "cell two"),
    ])
    expect(underlined(t, "h")).toBe("A heading with")
    expect(underlined(t, "l")).toBe("second item ")
    expect(underlined(t, "q")).toBe("a quote line")
    expect(underlined(t, "c")).toBe("cell two")
  })

  it("underlines the passage in a one-line code block, and a display-math block whole", () => {
    const t = applyCorrections(tree(), MD, [corr("k", "const a = 1")])
    expect(underlined(t, "k")).toBe("const a = 1")
    const m = applyCorrections(tree(), MD, [corr("m", "x = y")])
    expect(underlined(m, "m").trim().length).toBeGreaterThan(0)
  })
})

describe("a fenced code block (D22)", () => {
  const CODE = [
    "Before.",
    "",
    "```python",
    "def f(x):",
    "    secret = x + 1",
    "    return secret * 2",
    "assert f(1) == 4",
    "```",
    "",
    "After.",
    "",
  ].join("\n")
  const t = () => renderBrief(CODE, { sourceNumbers: new Map() }) as Root
  const c = (passage: string): ViewCorrection => {
    const start = CODE.indexOf(passage)
    return {
      id: "k",
      start,
      end: start + passage.length,
      right: right("Right."),
      number: 1,
    }
  }

  it("underlines only the lines of the passage, not the whole block", () => {
    const out = applyCorrections(t(), CODE, [c("    return secret * 2")])
    expect(underlined(out, "k")).toBe("    return secret * 2")
    // The rest of the code is still there, outside the mark.
    expect(JSON.stringify(out)).toContain("def f(x):")
  })

  it("underlines a part of one line", () => {
    const out = applyCorrections(t(), CODE, [c("secret * 2")])
    expect(underlined(out, "k")).toBe("secret * 2")
  })

  it("keeps the box after the block", () => {
    const out = applyCorrections(t(), CODE, [c("assert f(1) == 4")])
    expect(before(out).k).toMatch(/^pre:/)
  })
})

describe("where the box goes (D24)", () => {
  it("is after the paragraph, the heading, the list item, the quote, the code, the math and the table", () => {
    const t = applyCorrections(tree(), MD, [
      corr("p", "Then more text."),
      corr("h", "A heading with"),
      corr("l", "second item "),
      corr("q", "a quote line"),
      corr("k", "const a = 1"),
      corr("m", "x = y"),
      corr("t", "cell two"),
    ])
    const where = before(t)
    expect(where.h).toMatch(/^h1:A heading/)
    expect(where.p).toMatch(/^p:A paragraph/)
    expect(where.l).toMatch(/^li:second item/) // inside the list, after the item
    expect(where.q).toMatch(/^blockquote:a quote line/) // after the whole quote
    expect(where.k).toMatch(/^pre:const a = 1/)
    expect(where.m).toMatch(/^span:/) // after the display-math block
    expect(where.t).toMatch(/^table:/) // after the whole table
    // A list item's box is an item of the list.
    const ul = find(t, "ul")[0]
    expect(
      ul.children.filter((c) => c.type === "element" && c.tagName === "li")
    ).toHaveLength(3)
  })

  it("puts two boxes after one block in the order their passages start, and lets passages overlap", () => {
    const first = "A paragraph with _plaintext_"
    const second = "plaintext_, **bold**, a [link here]"
    const third = "Then more text."
    const t = applyCorrections(tree(), MD, [
      corr("c", third),
      corr("b", second),
      corr("a", first),
    ])
    const kids = t.children.filter((c): c is Element => c.type === "element")
    const i = kids.findIndex((k) => k.tagName === "p")
    // The paragraph, then the boxes a, b, c (their passages start in that order).
    expect(
      kids.slice(i, i + 4).map((k) => k.properties.dataId ?? k.tagName)
    ).toEqual(["p", "a", "b", "c"])
    // Where a and b overlap, the text is in both marks.
    expect(underlined(t, "a")).toContain("plaintext")
    expect(underlined(t, "b")).toContain("plaintext")
  })

  it("puts a box at the end when no block holds the passage's start", () => {
    const t = applyCorrections(
      tree(),
      MD,
      [{ ...corr("e", "Last paragraph"), start: 5 }].map((c) => ({
        ...c,
        end: 8,
      }))
    )
    expect(find(t, BOX).length).toBe(1)
  })
})

describe("what it leaves alone (D25, D30)", () => {
  it("returns the same tree for no corrections and never changes the one it is given", () => {
    const t = tree()
    expect(applyCorrections(t, MD, [])).toBe(t)
    const before = JSON.stringify(t)
    applyCorrections(t, MD, [corr("c1", "Then more text.")])
    expect(JSON.stringify(t)).toBe(before)
  })

  it("leaves the rendered text outside the marks and boxes as it was", () => {
    const t = tree()
    const done = applyCorrections(t, MD, [
      corr("c1", "Then more text."),
      corr("c2", "second item "),
    ])
    const strip = (r: Root) => {
      const copy = structuredClone(r)
      const walk = (p: Root | Element) => {
        p.children = (p.children as RootContent[])
          .filter(
            (k) =>
              !(
                k.type === "element" &&
                (k.tagName === BOX ||
                  (k.tagName === "li" && find(k, BOX).length))
              )
          )
          .flatMap((k) =>
            k.type === "element" && k.tagName === MARK
              ? (k.children as RootContent[])
              : [k]
          ) as never
        for (const k of p.children as RootContent[])
          if (k.type === "element") walk(k)
      }
      walk(copy)
      return text(copy)
    }
    expect(strip(done)).toBe(text(t))
  })

  it("skips a range that is empty or outside the text", () => {
    const t = applyCorrections(tree(), MD, [
      { ...corr("a", "Then more text."), end: 0 },
      { ...corr("b", "Then more text."), start: MD.length, end: MD.length + 5 },
    ])
    expect(find(t, BOX)).toHaveLength(0)
    expect(find(t, MARK)).toHaveLength(0)
  })
})
