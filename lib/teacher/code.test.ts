import { describe, expect, it } from "vitest"

import { codeLanguage } from "./code"
import { highlight } from "./highlight"

// v3 T005: the names of wireframes C.

const NAMES: [string, string | null][] = [
  ["rust", "Rust"],
  ["python", "Python"],
  ["py", "Python"],
  ["javascript", "JavaScript"],
  ["js", "JavaScript"],
  ["jsx", "JavaScript"],
  ["typescript", "TypeScript"],
  ["ts", "TypeScript"],
  ["tsx", "TypeScript"],
  ["java", "Java"],
  ["kotlin", "Kotlin"],
  ["swift", "Swift"],
  ["c", "C"],
  ["cpp", "C++"],
  ["c++", "C++"],
  ["cs", "C#"],
  ["c#", "C#"],
  ["csharp", "C#"],
  ["go", "Go"],
  ["ruby", "Ruby"],
  ["php", "PHP"],
  ["sql", "SQL"],
  ["html", "HTML"],
  ["css", "CSS"],
  ["json", "JSON"],
  ["yaml", "YAML"],
  ["yml", "YAML"],
  ["toml", "TOML"],
  ["markdown", "Markdown"],
  ["md", "Markdown"],
  ["bash", null],
  ["sh", null],
  ["zsh", null],
  ["shell", null],
  ["console", null],
]

describe("the language a block names", () => {
  it.each(NAMES)("%s", (name, label) => {
    const known = codeLanguage(name)
    expect(known?.label).toBe(label)
    // Its grammar is registered: highlighting does not throw and keeps the text.
    expect(() => highlight(known!.grammar, "x = 1")).not.toThrow()
  })

  it("reads any case", () => {
    expect(codeLanguage("Rust")?.label).toBe("Rust")
    expect(codeLanguage("JSON")?.label).toBe("JSON")
  })

  it("knows no other name, and no name", () => {
    for (const name of [undefined, "", "rs", "text", "mermaid", "constructor"])
      expect(codeLanguage(name), String(name)).toBeNull()
  })
})
