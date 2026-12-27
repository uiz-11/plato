// The end of a paragraph, list item, heading or table cell of the teacher's
// keeps its last two Chinese characters on one line, by the rule titles
// follow (`TAIL` in fit.tsx, D44). Text that ends in anything else is left alone.

import type { Element, ElementContent, Root, Text } from "hast"
import { visit } from "unist-util-visit"

import { tailOf } from "./fit"

const ENDS = new Set([
  "p",
  "li",
  "td",
  "th",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
])
/** What the end of a line may be inside of. Code and formulas are left alone. */
const INLINE = new Set(["strong", "em"])
/** A longer run of marks may have to break, or it would widen the page. */
const MAX_TAIL = 8

/** The text a line ends with, and the element it is in. */
function lastText(
  parent: Element,
  children: ElementContent[]
): { parent: Element; text: Text } | null {
  for (const child of [...children].reverse()) {
    if (child.type === "text") {
      if (child.value.trim() === "") continue
      return { parent, text: child }
    }
    if (child.type === "element" && INLINE.has(child.tagName))
      return lastText(child, child.children)
    return null
  }
  return null
}

export function keepTails() {
  return (tree: Root) => {
    visit(tree, "element", (el) => {
      if (!ENDS.has(el.tagName)) return
      // An item's own words come before the list or the block inside it.
      const block = el.children.findIndex(
        (c) =>
          c.type === "element" &&
          ["p", "ul", "ol", "pre", "blockquote", "table"].includes(c.tagName)
      )
      const last = lastText(
        el,
        block < 0 ? el.children : el.children.slice(0, block)
      )
      if (!last) return
      const { parent, text } = last
      const words = text.value.trimEnd()
      const tail = tailOf(words)
      if (tail === "" || tail.length > MAX_TAIL) return
      const space = text.value.slice(words.length)
      const kept: ElementContent[] = [
        { type: "text", value: words.slice(0, words.length - tail.length) },
        {
          type: "element",
          tagName: "span",
          properties: { className: ["whitespace-nowrap"] },
          children: [{ type: "text", value: tail }],
        },
        { type: "text", value: space },
      ]
      parent.children.splice(
        parent.children.indexOf(text),
        1,
        ...kept.filter((c) => c.type !== "text" || c.value !== "")
      )
    })
  }
}
