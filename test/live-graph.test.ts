import { describe, expect, it } from "vitest"

import { importsOf, stringsOf, swiftStrings } from "./live-graph"

// The walker behind v2 D135's words audit.

describe("importsOf", () => {
  it("reads static imports, re-exports, await import() and next/dynamic", () => {
    const text = `
      import a from "./a"
      import type { B } from "./b"
      export { c } from "./c"
      export * from "./d"
      const e = await import("./e")
      const F = dynamic(() => import("./f"), { ssr: false })
      const g = import(path)
    `
    expect(importsOf("x.tsx", text).sort()).toEqual(
      ["./a", "./b", "./c", "./d", "./e", "./f"].sort()
    )
  })
})

describe("stringsOf", () => {
  it("reads literals, template parts and JSX text, and skips paths, types, names and styles", () => {
    const text = `
      import x from "./course-card"
      type Kind = "course"
      const o = { "build-line": 1, k: "shown" }
      const t = \`a \${o.k} template\`
      export const C = () => (
        <p className="course-row" data-slot="build-line" aria-label="label here">
          Words in JSX
        </p>
      )
    `
    expect(stringsOf("x.tsx", text).map((s) => s.text.trim())).toEqual([
      "shown",
      "a",
      "template",
      "label here",
      "Words in JSX",
    ])
  })
})

describe("swiftStrings", () => {
  it("reads string literals and not comments", () => {
    const text = `// a "comment"\nlet a = "one" /* "two" */\nlet b = "url: http://x" // "three"\n`
    expect(swiftStrings("a.swift", text).map((s) => s.text)).toEqual([
      "one",
      "url: http://x",
    ])
  })
})
