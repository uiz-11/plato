import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { Prose, proseTree } from "@/components/plato/tutor/prose"

import { ChatProse, source } from "./chat-prose"

// v3 T005 (FR-004, SC-003's lines on code).

const labels = { copy: "Copy", copied: "Copied", terminal: "终端" }
const html = (s: string) =>
  renderToStaticMarkup(<ChatProse labels={labels}>{s}</ChatProse>)
const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``

const RUST = 'fn main() {\n\tlet x: u8 = 4; // n\n    let s = "hi";\n}\n'

describe("a block of code in the chat", () => {
  it("has its language, Copy and three colours and more", () => {
    const h = html(fence("rust", RUST))
    expect(h).toContain("<span>Rust</span>")
    expect(h).toContain(">Copy<")
    for (const part of ["keyword", "type", "string", "number", "comment"])
      expect(h, part).toContain(`class="hljs-${part}"`)
  })

  it("says Terminal, in the caller's word, for a shell", () => {
    expect(html(fence("sh", "ls"))).toContain("<span>终端</span>")
  })

  it.each(["", "mermaid"])(
    "has no name and no colours for %j, and still Copy",
    (lang) => {
      const h = html(fence(lang, "let x = 1"))
      expect(h).toContain("<span></span>")
      expect(h).toContain(">Copy<")
      expect(h).not.toContain("hljs")
    }
  )

  it("gives Copy the block's source, character for character", () => {
    for (const code of [RUST, "a\n\n  b  \n\n", "中文 $5 <b> & \\n"]) {
      const tree = proseTree(fence("rust", code))
      const pre = tree.children.find((n) => n.type === "element")!
      expect(source(pre as never)).toEqual({ code, language: "rust" })
    }
  })

  it("leaves a formula a formula and code in a sentence as it is", () => {
    const h = html("$$\nx^2\n$$\n\nuse `let` here")
    expect(h).toContain("katex-display")
    expect(h).not.toContain("plato-code")
  })
})

describe("lessons look as before (T005)", () => {
  it("draws a plain block, with no bar and no colours", () => {
    expect(
      renderToStaticMarkup(<Prose>{fence("rust", "let x = 1")}</Prose>)
    ).toBe(
      '<div class="plato-prose"><pre><code class="language-rust">let x = 1\n</code></pre></div>'
    )
  })

  it("loads no colouring: nothing of a lesson imports the chat's code (D81)", () => {
    const dir = join(process.cwd(), "components/plato/tutor")
    const files = readdirSync(dir).filter((f) => !f.includes(".test."))
    expect(files).toContain("prose.tsx")
    for (const f of files)
      expect(readFileSync(join(dir, f), "utf8"), f).not.toMatch(
        /from "[^"]*(teacher\/|lowlight|highlight)/
      )
  })
})
