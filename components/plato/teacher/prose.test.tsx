import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { Prose } from "./prose"

const html = (s: string) => renderToStaticMarkup(<Prose>{s}</Prose>)
const hasNo = (h: string, ...bad: string[]) => {
  for (const b of bad) expect(h, b).not.toContain(b)
  // Nor any tag that carries an address (the words may say "src=").
  expect(h).not.toMatch(/<[a-z][^>]*\s(href|src|srcset|xlink:href)=/i)
}

describe("the tutor's Markdown (D19, D20)", () => {
  it("keeps a dollar sign a dollar sign", () => {
    expect(html("5% of $100 is $5")).toBe(
      '<div class="plato-prose"><p lang="en">5% of $100 is $5</p></div>'
    )
    expect(html("$5 and $6, and $x$")).not.toContain("katex")
  })

  it("draws a formula between $$ in a sentence and on its own", () => {
    expect(html("so $$x^2$$ here")).toContain('class="katex"')
    expect(html("$$\nx^2\n$$")).toContain("katex-display")
  })

  it("shows what KaTeX cannot read as its source, without the $$", () => {
    const bad = html("a $$\\frac{1}{$$ b")
    expect(bad).toContain("katex-error")
    expect(bad).toContain("\\frac{1}{")
    expect(bad).toContain("color:inherit")
    expect(bad).not.toContain("$$")
    expect(bad).toMatch(
      /^<div class="plato-prose"><p lang="en">a .* b<\/p><\/div>$/
    )
  })

  it("shows raw HTML, pictures and links as words", () => {
    const h = html(
      [
        '<img src="https://other.test/x.png"> and <b>bold</b>',
        "![a pic](https://other.test/p.png) and [a link](https://other.test/a)",
        "<script>alert(1)</script>",
        "<iframe src=https://other.test></iframe>",
        "[x](javascript:alert(1)) [y](data:text/html,hi)",
        "![ref pic][r] and [ref link][r]",
        "<https://other.test/auto>",
        "[r]: https://other.test/ref",
      ].join("\n\n")
    )
    hasNo(h, "<img", "<a ", "<script", "<iframe")
    expect(h).toContain("&lt;img src=")
    expect(h).toContain("a pic")
    expect(h).toContain("a link")
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(h).toContain("ref pic")
    expect(h).toContain("ref link")
    expect(h).toContain("https://other.test/auto")
    expect(h).not.toContain("https://other.test/ref")
  })

  it("draws HTML in code as code", () => {
    const h = html("`<b>x</b>`\n\n```html\n<img src=https://other.test/x>\n```")
    expect(h).toContain("<code>&lt;b&gt;x&lt;/b&gt;</code>")
    expect(h).toContain("&lt;img src=https://other.test/x&gt;")
    hasNo(h, "<img", "<b>")
  })

  it("does not let KaTeX make links, pictures or macros of its own", () => {
    for (const f of [
      "\\href{https://other.test}{go}",
      "\\url{https://other.test}",
      "\\includegraphics{https://other.test/x.png}",
    ]) {
      const h = html(`$$${f}$$`)
      hasNo(h, "<a ", "<img")
      // With trust off KaTeX gives the macro's name as words, with no link.
      expect(h, f).toMatch(/\\(href|url|includegraphics)/)
    }
  })
})

describe("the teacher's tables (v3 FR-004)", () => {
  const table = (...lines: string[]) => html(lines.join("\n"))
  /** The words of each cell, row by row. */
  const rows = (h: string) =>
    [...h.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
      [...row.matchAll(/<t[hd][^>]*><div>([\s\S]*?)<\/div><\/t[hd]>/g)].map(
        ([, words]) => words
      )
    )

  it("shows rows and columns and none of the table's own marks", () => {
    const h = table("| a | b |", "|---|:-:|", "| **c** | d |")
    expect(rows(h)).toEqual([
      ["a", "b"],
      ["<strong>c</strong>", "d"],
    ])
    expect(h).toContain('<div class="plato-table focus-ring"><table><thead>')
    expect(h).toContain("text-align:center")
    expect(h).not.toContain("|")
    expect(h).not.toContain("---")
  })

  it("shows code and a formula in a cell, and \\| as |", () => {
    const h = table("| a | b |", "|-|-|", "| `x\\|y` | $$n^2$$ or a\\|b |")
    const [, [code, rest]] = rows(h)
    expect(code).toBe("<code>x|y</code>")
    expect(rest).toContain('class="katex"')
    expect(rest).toContain("or a|b")
  })

  it("shows every cell of a row longer than the header, under an empty one", () => {
    const h = table("| a | b |", "|-|-|", "| 1 | 2 | 3 | 4 |", "| 5 |")
    expect(rows(h)).toEqual([
      ["a", "b", "", ""],
      ["1", "2", "3", "4"],
      ["5", "", "", ""],
    ])
  })

  it("leaves a | in a sentence and a table in a block of code as typed", () => {
    expect(table("a | b, and |c|")).toContain(">a | b, and |c|</p>")
    const code = table("```", "| a |", "|---|", "```")
    expect(code).toContain("<pre><code>| a |\n|---|\n</code></pre>")
    expect(code).not.toContain("<table")
  })

  it("takes nothing else of GFM", () => {
    expect(table("~~x~~ www.example.com [^1]")).toContain(
      ">~~x~~ www.example.com [^1]</p>"
    )
  })
})

describe("the last characters of a line of Chinese", () => {
  const kept = (s: string) =>
    [
      ...html(s).matchAll(/<span class="whitespace-nowrap">([^<]*)<\/span>/g),
    ].map(([, words]) => words)

  it("keeps the last two of a paragraph, an item, a heading and a cell", () => {
    expect(kept("第一段说完了。\n\n你说说看：在哪上？")).toEqual([
      "完了。",
      "哪上？",
    ])
    expect(kept("## 先看这里")).toEqual(["这里"])
    expect(kept("1. 直接复制\n2. 外面的\n   - 里面的")).toEqual([
      "复制",
      "面的",
      "面的",
    ])
    expect(kept("- 第一条\n\n- 第二条")).toEqual(["一条", "二条"])
    expect(kept("| 名字 | 什么时候 |\n|-|-|\n| 日食 | 在新月 |")).toEqual([
      "名字",
      "时候",
      "日食",
      "新月",
    ])
  })

  it("goes into bold words, and changes no word", () => {
    expect(html("记住：**不能再用了**")).toContain(
      '<strong>不能再<span class="whitespace-nowrap">用了</span></strong>'
    )
  })

  it("takes the character before from the words before, bold or not", () => {
    const span = (s: string) => `<span class="whitespace-nowrap">${s}</span>`
    for (const [said, end] of [
      [
        "这叫做**满月**吗？",
        `这叫做<strong>满</strong>${span("<strong>月</strong>吗？")}`,
      ],
      ["它叫**满月**。", `它叫${span("<strong>满月</strong>。")}`],
      ["它叫满**月**", `它叫${span("满<strong>月</strong>")}`],
      [
        "它叫***满月***吗",
        `满</strong></em>${span("<em><strong>月</strong></em>吗")}`,
      ],
      ["- 它叫**满月**吗\n  - 对的", span("<strong>月</strong>吗")],
    ])
      expect(html(said), said).toContain(end)
  })

  it("does not reach over code or a formula", () => {
    expect(html("看 `moon` 呢？")).toContain("<code>moon</code>")
    expect(kept("看 `moon` 呢？")).toEqual(["呢？"])
    expect(kept("看**一下 `moon`**呢？")).toEqual(["呢？"])
  })

  it("leaves English, code, formulas and a long run of marks alone", () => {
    for (const s of [
      "The end of it.",
      "看 `变量名`",
      "```\n一段代码\n```",
      "看 $$x$$",
      `真的${"！".repeat(200)}`,
    ])
      expect(kept(s), s).toEqual([])
  })
})
