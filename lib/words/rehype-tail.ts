// The end of a paragraph, list item, heading or table cell of the teacher's
// keeps its last two Chinese characters on one line, by the rule titles
// follow (`TAIL` in fit.tsx, D44). Text that ends in anything else is left alone.

import type { ElementContent, Root, Text } from "hast"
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

/** The texts a line ends with, the last one first, up to code or a formula. */
function lastTexts(children: ElementContent[], found: Text[] = []) {
  for (const child of [...children].reverse()) {
    if (child.type === "text") found.push(child)
    else if (child.type === "element" && INLINE.has(child.tagName)) {
      // Code inside bold words ends the run too.
      if (!lastTexts(child.children, found).whole)
        return { found, whole: false }
    } else return { found, whole: false }
  }
  return { found, whole: true }
}

const lengthOf = (node: ElementContent): number =>
  node.type === "text"
    ? node.value.length
    : node.type === "element"
      ? node.children.reduce((n, c) => n + lengthOf(c), 0)
      : 0

/** `children` in two, the second with the last `size` characters. Bold words are bold in both. */
function cut(
  children: ElementContent[],
  size: number
): [ElementContent[], ElementContent[]] {
  const head = [...children]
  const end: ElementContent[] = []
  while (size > 0) {
    const last = head.pop()!
    const length = lengthOf(last)
    if (length <= size) {
      end.unshift(last)
      size -= length
      continue
    }
    if (last.type === "text") {
      head.push({ type: "text", value: last.value.slice(0, -size) })
      end.unshift({ type: "text", value: last.value.slice(-size) })
    } else if (last.type === "element") {
      const [before, after] = cut(last.children, size)
      head.push({ ...last, children: before })
      end.unshift({ ...last, children: after })
    }
    size = 0
  }
  return [head, end]
}

/** The last `tail` characters before `space` in a no-wrap span, inside the bold words when all of them are there. */
function keep(
  children: ElementContent[],
  tail: number,
  space: number
): ElementContent[] {
  const last = children.at(-1)
  if (last?.type === "element" && space === 0 && lengthOf(last) >= tail)
    return [
      ...children.slice(0, -1),
      { ...last, children: keep(last.children, tail, 0) },
    ]
  const [rest, spaces] = cut(children, space)
  const [head, kept] = cut(rest, tail)
  return [
    ...head,
    {
      type: "element",
      tagName: "span",
      properties: { className: ["whitespace-nowrap"] },
      children: kept,
    },
    ...spaces,
  ]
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
      const own = block < 0 ? el.children : el.children.slice(0, block)
      const text = lastTexts(own)
        .found.reverse()
        .map((t) => t.value)
        .join("")
      const words = text.trimEnd()
      const tail = tailOf(words)
      if (tail === "" || tail.length > MAX_TAIL) return
      el.children = [
        ...keep(own, tail.length, text.length - words.length),
        ...(block < 0 ? [] : el.children.slice(block)),
      ]
    })
  }
}
