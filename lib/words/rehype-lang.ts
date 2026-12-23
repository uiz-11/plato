// The one rule of the tutor's Markdown that marks blocks with their language
// (v2.1 T003, D43): a paragraph, list item, heading, table cell or quote gets
// `lang` from the text of that element, children included, unless it has one.

import type { Element, Nodes, Root } from "hast"
import { visit } from "unist-util-visit"

import { langOf } from "./lang"

export const LANG_BLOCKS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "blockquote",
])

function textOf(node: Nodes): string {
  if (node.type === "text") return node.value
  return "children" in node ? node.children.map(textOf).join("") : ""
}

export function langBlocks() {
  return (tree: Root) => {
    visit(tree, "element", (el: Element) => {
      if (!LANG_BLOCKS.has(el.tagName)) return
      el.properties ??= {}
      if (el.properties.lang === undefined)
        el.properties.lang = langOf(textOf(el))
    })
  }
}
