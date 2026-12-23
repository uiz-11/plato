import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { Prose } from "./prose"
import { CitesContext } from "./source-mark"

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

describe("the source numbers in the text (D125)", () => {
  const cites = {
    f1: {
      n: 1,
      title: "Docs",
      site: "docs.test",
      url: "https://docs.test/a",
      passage: "A passage.",
    },
    f2: {
      n: 2,
      title: "Spec",
      site: "spec.test",
      url: "https://spec.test/b",
      passage: "Another.",
    },
  }
  const withCites = (s: string) =>
    renderToStaticMarkup(
      <CitesContext.Provider value={cites}>
        <Prose>{s}</Prose>
      </CitesContext.Provider>
    )

  it("shows the id of a fact in the material as the source's number, named Source 1", () => {
    const h = withCites(
      "A proxy sits between two programs [f1]. Rules too [f2]."
    )
    expect(h).toContain('aria-label="Source 1"')
    expect(h).toContain('aria-label="Source 2"')
    expect(h).not.toContain("[f1]")
  })

  it("removes an id that is not in the lesson's material, and the brackets of anything else stay", () => {
    const h = withCites("Said [f9] and [a note] and [f1]")
    expect(h).not.toContain("f9")
    expect(h).toContain("[a note]")
    expect(h).toContain('aria-label="Source 1"')
  })

  it("leaves an id in code as written, and shows no number without material", () => {
    expect(withCites("`[f1]` stays")).toContain("[f1]")
    const h = html("only [f1] here")
    expect(h).not.toContain("Source")
    expect(h).not.toContain("f1")
  })
})
