import { describe, expect, it } from "vitest"

import { MAX_BLOCK_WORDS, MAX_WORDS, pickWords, type Said } from "./words"

const teacher = (text: string): Said => ({ who: "tutor", text })
const learner = (text: string): Said => ({ who: "learner", text })

const block = (from: number, lines = 40) =>
  [
    "```rust",
    ...Array.from({ length: lines }, (_, i) => `let name_${from + i} = 1;`),
    "```",
  ].join("\n")

describe("the words of a chat (v3.1 FR-004)", () => {
  it("gives none for a chat without any", () => {
    expect(pickWords([])).toEqual([])
    expect(pickWords([teacher("你好。"), learner("好的")])).toEqual([])
  })

  it("puts names from code first, the latest first in each group", () => {
    expect(
      pickWords([
        teacher("先看 `Vec` 和 ownership。"),
        teacher("再看 `tokio` 和 borrow checker。"),
      ])
    ).toEqual(["tokio", "Vec", "borrow checker", "ownership"])
  })

  it("takes identifiers of a block, without keywords, short ones, comments and strings", () => {
    const code = [
      "```rust",
      "// commented_out here",
      "/* also_this */",
      'let user_count = load("hidden_word"); // trailing_note',
      "fn id(x: Vec<u8>) {}",
      "```",
      "```sh",
      "kubectl get pods # shell_note",
      "```",
    ].join("\n")
    expect(pickWords([teacher(code)]).sort()).toEqual(
      ["Vec", "get", "kubectl", "load", "pods", "user_count"].sort()
    )
  })

  it("keeps a word of the language that a sentence holds", () => {
    expect(pickWords([teacher("用 `await`，还有 go 和 `ls`。")])).toEqual([
      "ls",
      "await",
      "go",
    ])
  })

  it("keeps up to 3 words in a row whole, and of a sentence only names", () => {
    expect(pickWords([teacher("这是 borrow checker 的事。")])).toEqual([
      "borrow checker",
    ])
    expect(
      pickWords([teacher("The compiler will reject useState in this case.")])
    ).toEqual(["useState"])
  })

  it("finds the names in a pasted error, and reads no Markdown in it", () => {
    expect(
      pickWords([
        learner(
          "thread main panicked at BorrowMutError in __init__ of app.core::run E0499"
        ),
      ])
    ).toEqual(["E0499", "app.core::run", "__init__", "BorrowMutError"])
  })

  it("reads the learner's fences and backquotes as code", () => {
    expect(
      pickWords([learner("```\nlet my_value = 1;\n```\n那个 `git stash` 呢")])
    ).toEqual(["git stash", "my_value"])
  })

  it("counts a word once, spelled as the latest time", () => {
    expect(
      pickWords([teacher("讲讲 istio。"), teacher("也就是 Istio。")])
    ).toEqual(["Istio"])
  })

  it("keeps the sentences' words beside long blocks of code", () => {
    const chat = [
      teacher("重点是 ownership 和 borrow checker。"),
      teacher("可以 `await`，也可以写 go。"),
      ...Array.from({ length: 5 }, (_, i) => teacher(block(i * 100))),
    ]
    const words = pickWords(chat)
    for (const w of ["ownership", "borrow checker", "await", "go"])
      expect(words).toContain(w)
    // Of the blocks, the latest names.
    expect(words).toContain("name_439")
    expect(words).not.toContain("name_0")
  })

  it("takes 10 words from blocks alone, also with places free, and 50 in all", () => {
    expect(pickWords([teacher(block(0, 80))])).toHaveLength(MAX_BLOCK_WORDS)
    expect(pickWords([teacher(block(0, 3))])).toHaveLength(3)
    // A word that a sentence holds too is not the block's alone.
    expect(
      pickWords([teacher("讲 name_0。"), teacher(block(0, 30))])
    ).toHaveLength(MAX_BLOCK_WORDS + 1)
    const many = Array.from({ length: 60 }, (_, i) => `\`w${i}x\``).join(" ")
    expect(pickWords([teacher(many)])).toHaveLength(MAX_WORDS)
  })

  it("keeps the names beside Rust's lifetimes and in its attributes", () => {
    const code = [
      "```rust",
      "#[derive(Serialize)]",
      "#[tokio::main]",
      "impl<'a> Parser<'a> { part: &'a str }",
      "let c = 'q'; // trailing_note",
      "```",
    ].join("\n")
    const words = pickWords([teacher(code)])
    for (const w of ["derive", "Serialize", "tokio", "main", "Parser", "part"])
      expect(words).toContain(w)
    expect(words).not.toContain("trailing_note")
    // Elsewhere a single quote starts a string, and `#` a comment.
    expect(
      pickWords([teacher("```py\nload('hidden_word')  # shell_note\n```")])
    ).toEqual(["load"])
    expect(pickWords([teacher("```c\n#include <stdio.h>\n```")])).toContain(
      "stdio"
    )
  })

  it("takes the parts of what is too long to be one word", () => {
    expect(
      pickWords([teacher("`response_model = UserPublicWithItemsAndTeam`")])
    ).toEqual(["UserPublicWithItemsAndTeam", "response_model"])
    expect(
      pickWords([
        teacher("讲讲 HorizontalPodAutoscaler PodDisruptionBudget 吧。"),
      ])
    ).toEqual(["PodDisruptionBudget", "HorizontalPodAutoscaler"])
  })

  it("keeps what follows an address in Chinese", () => {
    expect(
      pickWords([teacher("看 https://docs.rs/tokio，里面的Pinned很重要")])
    ).toEqual(["Pinned"])
  })

  it("takes no formula, no address and no diagram of signs", () => {
    expect(
      pickWords([
        teacher("公式 $x_{max}$，见 https://doc.rust-lang.org/book 。"),
      ])
    ).toEqual([])
  })
})
