import type { Element, Nodes, Root } from "hast"
import { describe, expect, it } from "vitest"

import { langBlocks } from "./rehype-lang"
import { proseTree } from "@/components/plato/teacher/prose"

// v2.1 T003, D43: every block of the tutor's Markdown carries its language.
function blocks(md: string) {
  const out: [string, string | undefined, string][] = []
  const text = (n: Nodes): string =>
    n.type === "text"
      ? n.value
      : "children" in n
        ? n.children.map(text).join("")
        : ""
  const walk = (n: Nodes) => {
    if (n.type === "element") {
      const e = n as Element
      if (["p", "li", "h2", "td", "th", "blockquote"].includes(e.tagName))
        out.push([e.tagName, e.properties?.lang as string | undefined, text(e)])
    }
    if ("children" in n) n.children.forEach(walk)
  }
  walk(proseTree(md))
  return out
}

describe("langBlocks", () => {
  it("marks paragraphs by their own text", () => {
    expect(blocks("你好“世界”…\n\nPlato’s “answer”…")).toEqual([
      ["p", "zh-Hans", "你好“世界”…"],
      ["p", "en", "Plato’s “answer”…"],
    ])
  })
  it("marks list items, headings and quotes (the renderer has no tables)", () => {
    const got = blocks("## 标题\n\n- 第一\n- second\n\n> 引用")
    const langs = Object.fromEntries(got.map(([t, l, x]) => [t + x.trim(), l]))
    expect(langs["h2标题"]).toBe("zh-Hans")
    expect(langs["li第一"]).toBe("zh-Hans")
    expect(langs["lisecond"]).toBe("en")
    expect(langs["blockquote引用"]).toBe("zh-Hans")
  })
  it("takes a list item's language from its children", () => {
    const li = blocks("- Istio\n\n  入门").find(([t]) => t === "li")
    expect(li?.[1]).toBe("zh-Hans")
  })
  it("fixes today's behaviour: a Latin word in a Chinese block takes its language", () => {
    expect(blocks("Plato’s 入门")[0][1]).toBe("zh-Hans")
  })
})

describe("langBlocks on a tree that has a lang already", () => {
  it("does not override it", () => {
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "p",
          properties: { lang: "fr" },
          children: [{ type: "text", value: "你好" }],
        },
        {
          type: "element",
          tagName: "p",
          properties: {},
          children: [{ type: "text", value: "你好" }],
        },
      ],
    }
    langBlocks()(tree)
    expect((tree.children as Element[]).map((e) => e.properties.lang)).toEqual([
      "fr",
      "zh-Hans",
    ])
  })
})
