// Corrections drawn into a rendered brief (v1.5 T003, D21–D26): each passage
// gets a dotted underline and each correction a box after the block that
// holds the passage. A pure function of the HAST, the lesson's `.md` text
// and the corrections; the memoized tree it is given is never changed.

import type { Element, ElementContent, Root, RootContent, Text } from "hast"

/** A correction as a brief shows it. */
export type ViewCorrection = {
  /** Unique within the brief; the box's DOM id suffix. */
  id: string
  /** The passage's range in the lesson's `.md`: [start, end). */
  start: number
  end: number
  /** What is right, as an inline sentence. */
  right: Root
  /** The source's number on the Sources tab, or null if it has none. */
  number: number | null
}

type Range = [number, number]
type Parent = Root | Element

/** Elements that hold blocks or are blocks: a mark goes inside them, never around. */
const BLOCKS = new Set([
  "p",
  "li",
  "ul",
  "ol",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "pre",
  "div",
  "plato-analogy",
  "plato-figure",
  "plato-guess",
  "plato-misconception",
])

export const MARK = "plato-correction-mark"
export const BOX = "plato-correction"

const offsetsOf = (node: RootContent): Range | null => {
  const p = node.position
  return p?.start.offset != null && p.end.offset != null
    ? [p.start.offset, p.end.offset]
    : null
}

const positioned = (range: Range): { start: unknown; end: unknown } => ({
  start: { line: 0, column: 0, offset: range[0] },
  end: { line: 0, column: 0, offset: range[1] },
})

/**
 * The text of a fenced code block is the lines between its fences, so it is
 * placed there and cut like any text, not taken whole (D22). `gap` is the
 * block's range, fences included; an indented block, whose text is not a
 * slice of the source, keeps the gap.
 */
function fencedText(
  parent: Parent,
  node: Text,
  gap: Range,
  md: string
): Range | null {
  if (!(parent.type === "element" && parent.tagName === "code")) return null
  const first = md.indexOf("\n", gap[0])
  if (first < 0 || first >= gap[1]) return null
  const start = first + 1
  const end = start + node.value.length
  return end <= gap[1] && md.slice(start, end) === node.value
    ? [start, end]
    : null
}

/** The range of every node of `parent`, a node without one taking the gap (D22). */
function assign(
  parent: Parent,
  range: Range,
  ranges: WeakMap<object, Range>,
  md: string
): void {
  let prevEnd = range[0]
  const kids = parent.children as RootContent[]
  kids.forEach((k, i) => {
    const own = offsetsOf(k)
    if (own) {
      ranges.set(k, own)
      prevEnd = own[1]
    } else if (k.type === "text" && !k.value.trim()) {
      ranges.set(k, [prevEnd, prevEnd])
      return
    } else {
      let nextStart = range[1]
      for (let j = i + 1; j < kids.length; j++) {
        const q = offsetsOf(kids[j])
        if (q) {
          nextStart = q[0]
          break
        }
      }
      const gap: Range = [prevEnd, Math.max(prevEnd, nextStart)]
      ranges.set(
        k,
        (k.type === "text" && fencedText(parent, k, gap, md)) || gap
      )
      prevEnd = gap[1]
    }
    if (k.type === "element") assign(k, ranges.get(k)!, ranges, md)
  })
}

const wrap = (node: ElementContent, id: string): Element => ({
  type: "element",
  tagName: MARK,
  properties: { dataCorrection: id },
  children: [node],
  ...(offsetsOf(node as RootContent)
    ? { position: positioned(offsetsOf(node as RootContent)!) as never }
    : {}),
})

/** A text node cut at the passage, or wrapped whole when its text is not the source's (D23). */
function markText(
  node: Text,
  range: Range,
  passage: Range,
  id: string,
  md: string
): ElementContent[] {
  if (node.value !== md.slice(range[0], range[1])) return [wrap(node, id)]
  const from = Math.max(range[0], passage[0])
  const to = Math.min(range[1], passage[1])
  const piece = (a: number, b: number): Text => ({
    type: "text",
    value: md.slice(a, b),
    position: positioned([a, b]) as never,
  })
  return [
    ...(from > range[0] ? [piece(range[0], from)] : []),
    wrap(piece(from, to), id),
    ...(to < range[1] ? [piece(to, range[1])] : []),
  ]
}

/** Marks the passage in the children of `parent`, recursing into blocks and partly covered elements. */
function mark(
  parent: Parent,
  passage: Range,
  id: string,
  ranges: WeakMap<object, Range>,
  md: string
): void {
  const out: RootContent[] = []
  for (const k of parent.children as RootContent[]) {
    const r = ranges.get(k)
    if (!r || r[0] === r[1] || r[1] <= passage[0] || r[0] >= passage[1]) {
      out.push(k)
      continue
    }
    if (k.type === "text") {
      out.push(...(markText(k, r, passage, id, md) as RootContent[]))
      continue
    }
    if (k.type !== "element") {
      out.push(k)
      continue
    }
    const inside = r[0] >= passage[0] && r[1] <= passage[1]
    if (BLOCKS.has(k.tagName) || !inside) {
      mark(k, passage, id, ranges, md)
      out.push(k)
    } else out.push(wrap(k, id) as RootContent)
  }
  parent.children = out as never
}

/** The chain of [parent, index] from the root down to the node holding `at`. */
function pathTo(
  root: Root,
  at: number,
  ranges: WeakMap<object, Range>
): { parent: Parent; index: number; node: Element }[] {
  const path: { parent: Parent; index: number; node: Element }[] = []
  let parent: Parent = root
  for (;;) {
    const kids = parent.children as RootContent[]
    const index = kids.findIndex((k) => {
      const r = ranges.get(k)
      return k.type === "element" && !!r && r[0] <= at && at < r[1]
    })
    if (index < 0) return path
    const node = kids[index] as Element
    path.push({ parent, index, node })
    parent = node
  }
}

const isDisplayMath = (el: Element) =>
  Array.isArray(el.properties?.className) &&
  el.properties.className.includes("katex-display")

/** Where a correction's box goes: after the block the wireframes name (D24). */
function hostOf(
  path: { parent: Parent; index: number; node: Element }[]
): { parent: Parent; node: Element } | null {
  const first = (tag: string) => path.find((p) => p.node.tagName === tag)
  const table = first("table")
  if (table) return table
  const quote = first("blockquote")
  if (quote) return quote
  const items = path.filter((p) => p.node.tagName === "li")
  if (items.length) return items[items.length - 1]
  for (let i = path.length - 1; i >= 0; i--) {
    const p = path[i]
    if (
      BLOCKS.has(p.node.tagName) ||
      p.parent.type === "root" ||
      isDisplayMath(p.node)
    )
      return p
  }
  return null
}

const boxOf = (c: ViewCorrection, inList: boolean): Element => {
  const box: Element = {
    type: "element",
    tagName: BOX,
    properties: {
      dataId: c.id,
      dataNumber: c.number === null ? "" : String(c.number),
    },
    children: c.right.children as ElementContent[],
  }
  return inList
    ? {
        type: "element",
        tagName: "li",
        properties: { className: ["list-none"] },
        children: [box],
      }
    : box
}

/**
 * [param tree] with each of [param corrections] drawn in: its passage inside
 * `plato-correction-mark` elements and its box (`plato-correction`) after the
 * block that holds the passage's start. Corrections are taken in the order
 * their passages start; several boxes after one block are in that order too.
 * A correction whose range is empty or outside the text is left out.
 */
export function applyCorrections(
  tree: Root,
  md: string,
  corrections: readonly ViewCorrection[]
): Root {
  const sorted = [...corrections]
    .filter((c) => c.end > c.start && c.start >= 0 && c.end <= md.length)
    .sort((a, b) => a.start - b.start)
  if (!sorted.length) return tree
  const root = structuredClone(tree) as Root
  const ranges = new WeakMap<object, Range>()

  // The underlines, one correction at a time on the tree the last left.
  for (const c of sorted) {
    assign(root, [0, md.length], ranges, md)
    mark(root, [c.start, c.end], c.id, ranges, md)
  }
  // The boxes.
  assign(root, [0, md.length], ranges, md)
  const placed = new Map<Element, number>()
  for (const c of sorted) {
    const host = hostOf(pathTo(root, c.start, ranges))
    if (!host) {
      root.children.push(boxOf(c, false))
      continue
    }
    const kids = host.parent.children as ElementContent[]
    const at = kids.indexOf(host.node) + 1 + (placed.get(host.node) ?? 0)
    placed.set(host.node, (placed.get(host.node) ?? 0) + 1)
    kids.splice(at, 0, boxOf(c, host.node.tagName === "li"))
  }
  return root
}
