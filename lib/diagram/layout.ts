import type { Arrow, Box, Look } from "@/lib/tutor/pieces"

import { BOX_WORDS, SMALL_WORDS, pxOf, widthOf } from "./width"

// v2 T003: the layout of a diagram (plan: Diagrams; D27 to D30). A pure
// function: the same diagram always gives the same picture, on the server and
// in every browser.

export const CANVAS_W = 340
/** Boxes keep this far from the picture's left and right edges (their line). */
export const EDGE = 2
export const BOX_H = 40
export const BOX_PAD = 10
export const BOX_MIN_W = 44
/** D27: a small box stands this far from its box's side. */
export const SMALL_GAP = 4
/** Words on an arrow take this much height, centred in it (D26). */
export const WORDS_H = 19
/** An arrow starts and ends this far from its boxes. */
export const ARROW_GAP = 3
export const HEAD_LEN = 9
/** D28 */
export const HEAD_W = 10
export const SPREAD = 10
export const CORNER = 4
export const LIES_ON_NEAR = 4
export const LIES_ON_LEN = 12
/** Kept under LIES_ON_LEN, so that a page that rounds a point a little never measures more than 12. */
export const LIES_ON_MARGIN = 0.5
/** D29 */
export const WORDS_CLEAR = 3
/** plan, D141: an arrow's line, its head not counted, is at least 20 px long. */
export const MIN_ARROW = 20
/** D30 */
export const MAX_TRIES = 20000
/** Space kept around everything drawn, above and below. */
export const MARGIN = 4

const COLUMN_GAP = 18
/**
 * D142: two boxes in one column or row joined by an arrow stand this far
 * apart, so the straight arrow between them is 35 − 2 × 3 − 9 = 20 px without
 * its head.
 */
export const SAME_LAYER_GAP = 35
const ROW_GAP = 44
const ROW_GAP_WORDS = 64
const ROW_SIDE_GAP = 24
const ROW_SIDE_GAP_MAX = 60

export interface Pt {
  x: number
  y: number
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface DrawnBox extends Rect {
  /** The box's id; a small box has the id of the box it belongs to. */
  id: string
  words: string
  look?: Look
  small: boolean
}
export interface DrawnArrow {
  from: string
  to: string
  start: Pt
  tip: Pt
  /** The head's three corners: the tip, then the two at its base. */
  head: [Pt, Pt, Pt]
  words?: Rect & { text: string }
}
export interface Drawn {
  kind: "drawn"
  width: number
  height: number
  direction: "LR" | "TB"
  boxes: DrawnBox[]
  arrows: DrawnArrow[]
  /** D30: words placed on arrows, tried, for the whole diagram. */
  tries: number
}
export interface NotDrawn {
  kind: "description"
  reason:
    | "words-too-wide"
    | "arrow-to-itself"
    | "same-arrow-twice"
    | "too-many-tries"
    | "no-layout"
  tries: number
}
export type Layout = Drawn | NotDrawn

export interface DiagramInput {
  boxes: Box[]
  arrows: Arrow[]
}

// --- geometry ---------------------------------------------------------------

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y })
const len = (v: Pt) => Math.hypot(v.x, v.y)

function distPointSeg(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a)
  const l2 = ab.x * ab.x + ab.y * ab.y
  let t = l2 ? ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * ab.x), p.y - (a.y + t * ab.y))
}

function cross(o: Pt, a: Pt, b: Pt) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

function segsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  )
    return true
  const on = (p: Pt, q: Pt, r: Pt) =>
    Math.min(p.x, q.x) <= r.x &&
    r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y &&
    r.y <= Math.max(p.y, q.y)
  return (
    (d1 === 0 && on(c, d, a)) ||
    (d2 === 0 && on(c, d, b)) ||
    (d3 === 0 && on(a, b, c)) ||
    (d4 === 0 && on(a, b, d))
  )
}

function pointInRect(p: Pt, r: Rect): boolean {
  return p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h
}

const corners = (r: Rect): Pt[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h },
  { x: r.x, y: r.y + r.h },
]

/** Whether segment a-b touches the inside or the edge of r. */
export function segHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  if (pointInRect(a, r) || pointInRect(b, r)) return true
  const c = corners(r)
  for (let i = 0; i < 4; i++)
    if (segsIntersect(a, b, c[i], c[(i + 1) % 4])) return true
  return false
}

/** The shortest distance between segment a-b and rect r (0 when they meet). */
export function distSegRect(a: Pt, b: Pt, r: Rect): number {
  if (segHitsRect(a, b, r)) return 0
  const c = corners(r)
  let d = Math.min(distPointSeg(a, c[0], c[1]), distPointSeg(b, c[0], c[1]))
  for (let i = 0; i < 4; i++) {
    const p = c[i]
    const q = c[(i + 1) % 4]
    d = Math.min(
      d,
      distPointSeg(a, p, q),
      distPointSeg(b, p, q),
      distPointSeg(p, a, b)
    )
  }
  return d
}

function pointInTriangle(p: Pt, [a, b, c]: [Pt, Pt, Pt]): boolean {
  const d1 = cross(a, b, p)
  const d2 = cross(b, c, p)
  const d3 = cross(c, a, p)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}

function distPointTriangle(p: Pt, t: [Pt, Pt, Pt]): number {
  if (pointInTriangle(p, t)) return 0
  return Math.min(
    distPointSeg(p, t[0], t[1]),
    distPointSeg(p, t[1], t[2]),
    distPointSeg(p, t[2], t[0])
  )
}

function distSegTriangle(a: Pt, b: Pt, t: [Pt, Pt, Pt]): number {
  if (pointInTriangle(a, t) || pointInTriangle(b, t)) return 0
  let d = Infinity
  for (let i = 0; i < 3; i++) {
    const p = t[i]
    const q = t[(i + 1) % 3]
    if (segsIntersect(a, b, p, q)) return 0
    d = Math.min(
      d,
      distPointSeg(a, p, q),
      distPointSeg(b, p, q),
      distPointSeg(p, a, b)
    )
  }
  return d
}

function distRectTriangle(r: Rect, t: [Pt, Pt, Pt]): number {
  if (t.some((p) => pointInRect(p, r))) return 0
  const c = corners(r)
  let d = Infinity
  for (let i = 0; i < 4; i++)
    d = Math.min(d, distSegTriangle(c[i], c[(i + 1) % 4], t))
  return d
}

const rectsMeet = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.w + gap &&
  b.x < a.x + a.w + gap &&
  a.y < b.y + b.h + gap &&
  b.y < a.y + a.h + gap

/** The line of an arrow: from its start to the base of its head. */
export function lineOf(a: DrawnArrow): [Pt, Pt] {
  return [
    a.start,
    { x: (a.head[1].x + a.head[2].x) / 2, y: (a.head[1].y + a.head[2].y) / 2 },
  ]
}

/** How much of arrow a (start to tip) is within `near` px of arrow b, head included. */
export function lengthNear(
  a: DrawnArrow,
  b: DrawnArrow,
  near = LIES_ON_NEAR
): number {
  const v = sub(a.tip, a.start)
  const l = len(v)
  if (!l) return 0
  // Nothing of b is near a's box: none of a is near b.
  const xs = [b.start.x, b.tip.x, ...b.head.map((p) => p.x)]
  const ys = [b.start.y, b.tip.y, ...b.head.map((p) => p.y)]
  if (
    Math.max(a.start.x, a.tip.x) < Math.min(...xs) - near ||
    Math.min(a.start.x, a.tip.x) > Math.max(...xs) + near ||
    Math.max(a.start.y, a.tip.y) < Math.min(...ys) - near ||
    Math.min(a.start.y, a.tip.y) > Math.max(...ys) + near
  )
    return 0
  // The middles of pieces 0.1 px long.
  const steps = Math.ceil(l / 0.1)
  let n = 0
  for (let i = 0; i < steps; i++) {
    const p = {
      x: a.start.x + (v.x * (i + 0.5)) / steps,
      y: a.start.y + (v.y * (i + 0.5)) / steps,
    }
    if (
      distPointSeg(p, b.start, b.tip) <= near ||
      distPointTriangle(p, b.head) <= near
    )
      n++
  }
  return (n * l) / steps
}

// --- the checks (plan: Diagrams; D28, D29) ----------------------------------

export type Rule =
  | "inside"
  | "boxes-overlap"
  | "words-leave-box"
  | "arrow-crosses-box"
  | "arrow-lies-on-arrow"
  | "arrow-words-touch"
  | "arrow-too-short"

const ruleChecks: Record<Rule, (d: Drawn) => boolean> = {
  inside: (d) =>
    d.boxes.every((b) => b.x >= 0 && b.x + b.w <= d.width) &&
    d.arrows.every(
      (a) => !a.words || (a.words.x >= 0 && a.words.x + a.words.w <= d.width)
    ),
  "boxes-overlap": (d) =>
    d.boxes.every((b, i) =>
      d.boxes.every((c, j) => j <= i || !rectsMeet(b, c))
    ),
  "words-leave-box": (d) =>
    d.boxes.every((b) => pxOf(b.words) + 2 * CORNER <= b.w),
  "arrow-crosses-box": (d) =>
    d.arrows.every((a) =>
      d.boxes.every((b) => {
        const [s, e] = lineOf(a)
        return !segHitsRect(s, e, b) && distRectTriangle(b, a.head) > 0
      })
    ),
  "arrow-lies-on-arrow": (d) =>
    d.arrows.every((a, i) =>
      d.arrows.every(
        (b, j) => j === i || lengthNear(a, b) <= LIES_ON_LEN - LIES_ON_MARGIN
      )
    ),
  "arrow-words-touch": (d) => {
    const words = d.arrows.flatMap((a) => (a.words ? [a.words] : []))
    return words.every(
      (w, i) =>
        wordsClear(w, d.boxes, d.arrows) &&
        words.every((o, j) => j === i || !rectsMeet(w, o, 1))
    )
  },
  // D141: the line, from the start to the middle of the head's base as drawn.
  "arrow-too-short": (d) =>
    d.arrows.every((a) => {
      const [s, e] = lineOf(a)
      return len(sub(e, s)) >= MIN_ARROW
    }),
}

export const RULES = Object.keys(ruleChecks) as Rule[]

/** Every rule a drawn diagram breaks; none for a layout Plato would draw. */
export function brokenRules(d: Drawn): Rule[] {
  return RULES.filter((r) => !ruleChecks[r](d))
}

function wordsClear(w: Rect, boxes: Rect[], arrows: DrawnArrow[]): boolean {
  if (boxes.some((b) => rectsMeet(w, b, 1))) return false
  for (const a of arrows) {
    const [s, e] = lineOf(a)
    if (distSegRect(s, e, w) < WORDS_CLEAR) return false
    if (distRectTriangle(w, a.head) < WORDS_CLEAR) return false
  }
  return true
}

// --- layers (D27) -------------------------------------------------------------

type Ranks = Map<string, number>

function longestRanks(ids: string[], arrows: Arrow[]): Ranks {
  const r: Ranks = new Map(ids.map((id) => [id, 0]))
  for (let i = 0; i < ids.length; i++)
    for (const a of arrows) {
      const v = r.get(a.from)! + 1
      if (r.get(a.to)! < v && v < ids.length) r.set(a.to, v)
    }
  return r
}

function bfsRanks(
  ids: string[],
  next: (id: string) => string[],
  starts: string[]
): Ranks {
  const r: Ranks = new Map()
  const run = (from: string[]) => {
    const q = [...from]
    for (const s of from) r.set(s, 0)
    while (q.length) {
      const u = q.shift()!
      for (const v of next(u))
        if (!r.has(v)) {
          r.set(v, r.get(u)! + 1)
          q.push(v)
        }
    }
  }
  run(starts)
  for (const id of ids) if (!r.has(id)) run([id])
  return r
}

function shortestRanks(ids: string[], arrows: Arrow[]): Ranks {
  const sources = ids.filter((id) => !arrows.some((a) => a.to === id))
  return bfsRanks(
    ids,
    (u) => arrows.filter((a) => a.from === u).map((a) => a.to),
    sources.length ? sources : [ids[0]]
  )
}

function distanceRanks(ids: string[], arrows: Arrow[]): Ranks {
  const next = (u: string) => [
    ...arrows.filter((a) => a.from === u).map((a) => a.to),
    ...arrows.filter((a) => a.to === u).map((a) => a.from),
  ]
  return bfsRanks(ids, (u) => ids.filter((v) => next(u).includes(v)), [ids[0]])
}

function layersOf(ids: string[], r: Ranks): string[][] {
  const used = [...new Set(ids.map((id) => r.get(id)!))].sort((a, b) => a - b)
  return used.map((k) => ids.filter((id) => r.get(id) === k))
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length < 2) return [xs]
  return xs.flatMap((x, i) =>
    permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])
  )
}

function product<T>(lists: T[][]): T[][] {
  return lists.reduce<T[][]>(
    (acc, l) => acc.flatMap((a) => l.map((x) => [...a, x])),
    [[]]
  )
}

/** Crossings of straight lines between box centres, for ordering (D27). */
function crossings(order: string[][], arrows: Arrow[]): number {
  const pos = new Map<string, Pt>()
  order.forEach((layer, i) =>
    layer.forEach((id, j) =>
      pos.set(id, { x: i * 100, y: (j - (layer.length - 1) / 2) * 50 })
    )
  )
  let n = 0
  for (let i = 0; i < arrows.length; i++)
    for (let j = i + 1; j < arrows.length; j++) {
      const a = arrows[i]
      const b = arrows[j]
      if (
        a.from === b.from ||
        a.from === b.to ||
        a.to === b.from ||
        a.to === b.to
      )
        continue
      if (
        segsIntersect(
          pos.get(a.from)!,
          pos.get(a.to)!,
          pos.get(b.from)!,
          pos.get(b.to)!
        )
      )
        n++
    }
  return n
}

// --- placing boxes and arrows -------------------------------------------------

interface Unit {
  box: Box
  mainW: number
  smallW: number
  /** Width with the small box and its gap. */
  w: number
}

const boxWidth = (words: string) =>
  Math.max(BOX_MIN_W, Math.ceil(pxOf(words)) + 2 * BOX_PAD)

function unitOf(box: Box): Unit {
  const mainW = boxWidth(box.words)
  const smallW = box.small ? boxWidth(box.small.words) : 0
  return { box, mainW, smallW, w: mainW + (box.small ? SMALL_GAP + smallW : 0) }
}

type Side = "left" | "right" | "top" | "bottom"

export interface Placed {
  boxes: DrawnBox[]
  /** Where each box's arrows start and end: its small box if it has one. */
  anchor: Map<string, DrawnBox>
}

function placeUnit(
  u: Unit,
  x: number,
  y: number,
  smallLeft: boolean,
  out: Placed
) {
  const b = u.box
  const mainX = smallLeft && b.small ? x + u.smallW + SMALL_GAP : x
  const main: DrawnBox = {
    id: b.id,
    words: b.words,
    look: b.look,
    small: false,
    x: mainX,
    y,
    w: u.mainW,
    h: BOX_H,
  }
  out.boxes.push(main)
  out.anchor.set(b.id, main)
  if (b.small) {
    const s: DrawnBox = {
      id: b.id,
      words: b.small.words,
      look: b.small.look,
      small: true,
      x: smallLeft ? x : mainX + u.mainW + SMALL_GAP,
      y,
      w: u.smallW,
      h: BOX_H,
    }
    out.boxes.push(s)
    out.anchor.set(b.id, s)
  }
}

function placeLR(
  order: string[][],
  units: Map<string, Unit>,
  arrows: Arrow[],
  sameLayerGap: number,
  lowerSingles = false
): Placed | null {
  const k = order.length
  const colW = order.map((col) =>
    Math.max(...col.map((id) => units.get(id)!.w))
  )
  const total = colW.reduce((a, b) => a + b, 0)
  const room = CANVAS_W - 2 * EDGE
  if (total > room) return null
  const gap = k > 1 ? (room - total) / (k - 1) : 0
  const layerOf = new Map<string, number>()
  order.forEach((col, i) => col.forEach((id) => layerOf.set(id, i)))
  const colGap = order.map((col) =>
    arrows.some((a) => col.includes(a.from) && col.includes(a.to))
      ? sameLayerGap
      : COLUMN_GAP
  )
  const heights = order.map(
    (col, i) => col.length * BOX_H + (col.length - 1) * colGap[i]
  )
  const H = Math.max(...heights)
  const out: Placed = { boxes: [], anchor: new Map() }
  let x = k > 1 ? EDGE : (CANVAS_W - colW[0]) / 2
  order.forEach((col, i) => {
    let y = (H - heights[i]) / 2
    // D143: a column of one box stands half a place lower, between two boxes of the next.
    if (lowerSingles && col.length === 1 && k > 1) y += (BOX_H + COLUMN_GAP) / 2
    for (const id of col) {
      const u = units.get(id)!
      const ux =
        i === 0 ? x : i === k - 1 ? x + colW[i] - u.w : x + (colW[i] - u.w) / 2
      let smallLeft = i === k - 1 && k > 1
      if (i > 0 && i < k - 1) {
        let before = 0
        let after = 0
        for (const a of arrows) {
          const other = a.from === id ? a.to : a.to === id ? a.from : null
          if (other === null) continue
          if (layerOf.get(other)! < i) before++
          else if (layerOf.get(other)! > i) after++
        }
        smallLeft = before > after
      }
      placeUnit(u, ux, y, smallLeft, out)
      y += BOX_H + colGap[i]
    }
    x += colW[i] + gap
  })
  return out
}

function placeTB(
  order: string[][],
  units: Map<string, Unit>,
  arrows: Arrow[],
  sameLayerGap: number
): Placed | null {
  const room = CANVAS_W - 2 * EDGE
  const wordsOnArrows = arrows.some((a) => a.words)
  const out: Placed = { boxes: [], anchor: new Map() }
  let y = 0
  for (const row of order) {
    const us = row.map((id) => units.get(id)!)
    const total = us.reduce((a, u) => a + u.w, 0)
    const inRow = arrows.filter(
      (a) => row.includes(a.from) && row.includes(a.to)
    )
    const need = inRow.length
      ? Math.max(
          sameLayerGap,
          ...inRow.map((a) => (a.words ? Math.ceil(pxOf(a.words)) + 4 : 0))
        )
      : ROW_SIDE_GAP
    if (total + (row.length - 1) * need > room) return null
    const avail = row.length > 1 ? (room - total) / (row.length - 1) : 0
    const g =
      row.length > 1 ? Math.max(need, Math.min(ROW_SIDE_GAP_MAX, avail)) : 0
    let x = (CANVAS_W - total - g * (row.length - 1)) / 2
    for (const u of us) {
      placeUnit(u, x, y, x + u.w / 2 > CANVAS_W / 2, out)
      x += u.w + g
    }
    y += BOX_H + (wordsOnArrows ? ROW_GAP_WORDS : ROW_GAP)
  }
  return out
}

/**
 * D145: a small box faces its arrows. Each box with a small box counts the
 * other ends of its arrows, in and out, left or right of it by the centre of
 * the other box and its small box together against the centre of its own; one
 * straight above or below counts on neither side. The small box goes to the
 * side with more; a tie, or none, keeps the side it was placed on (`main`'s).
 * Decided once from the places given: the span of a box and its small box is
 * the same on either side, so nothing else moves.
 */
export function facing(p: Placed, arrows: Arrow[]): Placed {
  const spans = new Map<string, { x: number; c: number }>()
  for (const b of p.boxes) {
    const s = spans.get(b.id)
    const x0 = Math.min(b.x, s?.x ?? b.x)
    const x1 = Math.max(b.x + b.w, s ? 2 * s.c - s.x : b.x + b.w)
    spans.set(b.id, { x: x0, c: (x0 + x1) / 2 })
  }
  const boxes = p.boxes.map((b) => ({ ...b }))
  const anchor = new Map<string, DrawnBox>()
  for (const b of boxes) if (b.small || !anchor.has(b.id)) anchor.set(b.id, b)
  for (const main of boxes) {
    const small = anchor.get(main.id)!
    if (main.small || small === main) continue
    const own = spans.get(main.id)!
    let left = 0
    let right = 0
    for (const a of arrows) {
      const other = a.from === main.id ? a.to : a.to === main.id ? a.from : null
      if (other === null) continue
      const dx = spans.get(other)!.c - own.c
      if (dx < -1e-6) left++
      else if (dx > 1e-6) right++
    }
    const wasLeft = small.x < main.x
    const toLeft = left > right ? true : right > left ? false : wasLeft
    if (toLeft === wasLeft) continue
    if (toLeft) {
      small.x = own.x
      main.x = own.x + small.w + SMALL_GAP
    } else {
      main.x = own.x
      small.x = own.x + main.w + SMALL_GAP
    }
  }
  return { boxes, anchor }
}

/**
 * D144: one box over two. A box qualifies when exactly two arrows leave it, to
 * A and B, and an arrow joins A and B either way; arrows into it do not count.
 * For each qualifying box in the tutor's order, the orders to try top to
 * bottom: layers by the shortest way from a start (D27's second), then A and B
 * both one layer under the box; in their row the box the arrow between them
 * leaves stands at once on the left of the other (with arrows both ways, the
 * first of the two in the tutor's order); fewest crossings first.
 */
export function overTwo(ids: string[], arrows: Arrow[]): string[][][] {
  const out: string[][][] = []
  for (const x of ids) {
    const outs = arrows.filter((a) => a.from === x).map((a) => a.to)
    if (outs.length !== 2) continue
    const [A, B] = outs
    const ab = arrows.some((a) => a.from === A && a.to === B)
    const ba = arrows.some((a) => a.from === B && a.to === A)
    if (!ab && !ba) continue
    const left =
      ab && ba ? (ids.indexOf(A) < ids.indexOf(B) ? A : B) : ab ? A : B
    const right = left === A ? B : A
    const r = shortestRanks(ids, arrows)
    r.set(A, r.get(x)! + 1)
    r.set(B, r.get(x)! + 1)
    for (const o of ordersOf(layersOf(ids, r), arrows))
      if (
        o.some(
          (l) => l.indexOf(right) === l.indexOf(left) + 1 && l.includes(left)
        )
      )
        out.push(o)
  }
  return out
}

/** D27: every order of the layers, fewest crossings first, then the tutor's order. */
function ordersOf(layers: string[][], arrows: Arrow[]): string[][][] {
  return product(layers.map((l) => permutations(l)))
    .map((o, i) => ({ o, i, c: crossings(o, arrows) }))
    .sort((a, b) => a.c - b.c || a.i - b.i)
    .map((x) => x.o)
}

const centre = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })

/**
 * How a layout picks the sides its arrows leave and reach: facing each other; facing, but where more than two
 * ends would share a side, those leave where the line between the centres leaves the box; or that way for all.
 */
type SidePolicy = "facing" | "crowded" | "exit"

function exitSide(r: Rect, to: Pt): Side {
  const c = centre(r)
  const dx = to.x - c.x
  const dy = to.y - c.y
  if (Math.abs(dy) * r.w > Math.abs(dx) * r.h) return dy > 0 ? "bottom" : "top"
  return dx > 0 ? "right" : "left"
}

function sidesOf(A: Rect, B: Rect, dir: "LR" | "TB"): [Side, Side] {
  const xOverlap = A.x < B.x + B.w && B.x < A.x + A.w
  const yOverlap = A.y < B.y + B.h && B.y < A.y + A.h
  const ca = centre(A)
  const cb = centre(B)
  const vertical =
    xOverlap && !yOverlap ? true : yOverlap && !xOverlap ? false : dir === "TB"
  if (vertical) return cb.y > ca.y ? ["bottom", "top"] : ["top", "bottom"]
  return cb.x > ca.x ? ["right", "left"] : ["left", "right"]
}

function sidePoint(r: Rect, side: Side, off: number): Pt {
  switch (side) {
    case "right":
      return { x: r.x + r.w + ARROW_GAP, y: r.y + r.h / 2 + off }
    case "left":
      return { x: r.x - ARROW_GAP, y: r.y + r.h / 2 + off }
    case "bottom":
      return { x: r.x + r.w / 2 + off, y: r.y + r.h + ARROW_GAP }
    case "top":
      return { x: r.x + r.w / 2 + off, y: r.y - ARROW_GAP }
  }
}

/** D28: arrows at one side of a box are spread along it. */
function drawArrows(
  p: Placed,
  arrows: Arrow[],
  dir: "LR" | "TB",
  sides: SidePolicy
): DrawnArrow[] {
  type End = { arrow: number; end: 0 | 1; box: DrawnBox; side: Side; other: Pt }
  const ends: End[] = []
  arrows.forEach((a, i) => {
    const A = p.anchor.get(a.from)!
    const B = p.anchor.get(a.to)!
    const [sa, sb] =
      sides === "exit"
        ? [exitSide(A, centre(B)), exitSide(B, centre(A))]
        : sidesOf(A, B, dir)
    ends.push({ arrow: i, end: 0, box: A, side: sa, other: centre(B) })
    ends.push({ arrow: i, end: 1, box: B, side: sb, other: centre(A) })
  })
  if (sides === "crowded") {
    const count = new Map<string, number>()
    const keyOf = (e: End) => `${p.boxes.indexOf(e.box)}:${e.side}`
    for (const e of ends) count.set(keyOf(e), (count.get(keyOf(e)) ?? 0) + 1)
    for (const e of ends)
      if (count.get(keyOf(e))! > 2) e.side = exitSide(e.box, e.other)
  }
  const pts: Pt[][] = arrows.map(() => [])
  const headW: number[] = arrows.map(() => HEAD_W)
  const groups = new Map<string, End[]>()
  for (const e of ends) {
    const key = `${p.boxes.indexOf(e.box)}:${e.side}`
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  for (const g of groups.values()) {
    const side = g[0].side
    const along = side === "left" || side === "right" ? "y" : "x"
    // In the order of the boxes at the other end, as seen from this side, so that they fan out without crossing.
    const mid = sidePoint(g[0].box, side, 0)
    const out = {
      left: { x: -1, y: 0 },
      right: { x: 1, y: 0 },
      top: { x: 0, y: -1 },
      bottom: { x: 0, y: 1 },
    }[side]
    const key = (e: End) => {
      const v = sub(e.other, mid)
      const ahead = v.x * out.x + v.y * out.y
      return ahead > 0 ? v[along] / ahead : Math.sign(v[along]) * Infinity
    }
    g.sort((a, b) => key(a) - key(b) || a.arrow - b.arrow)
    const L = along === "y" ? g[0].box.h : g[0].box.w
    const k = g.length
    const s = k > 1 ? Math.min(SPREAD, (L - 2 * CORNER) / (k - 1)) : SPREAD
    g.forEach((e, j) => {
      pts[e.arrow][e.end] = sidePoint(e.box, e.side, (j - (k - 1) / 2) * s)
      if (e.end === 1 && k > 1) headW[e.arrow] = Math.min(HEAD_W, s)
    })
  }
  return arrows.map((a, i) => {
    const [start, tip] = pts[i]
    return {
      from: a.from,
      to: a.to,
      start,
      tip,
      head: headOf(start, tip, headW[i]),
    }
  })
}

export function headOf(start: Pt, tip: Pt, w = HEAD_W): [Pt, Pt, Pt] {
  const v = sub(tip, start)
  const l = len(v) || 1
  const u = { x: v.x / l, y: v.y / l }
  const base = { x: tip.x - HEAD_LEN * u.x, y: tip.y - HEAD_LEN * u.y }
  const n = { x: -u.y * (w / 2), y: u.x * (w / 2) }
  return [
    tip,
    { x: base.x + n.x, y: base.y + n.y },
    { x: base.x - n.x, y: base.y - n.y },
  ]
}

// --- words on arrows (D29, D30) ----------------------------------------------

const PLACES = [0.5, 0.4, 0.6, 0.3, 0.7]
/** Words try first the places farthest from every other arrow, up to this far. */
const OWN_ARROW = 24

class OutOfTries extends Error {}

function placeWords(
  boxes: DrawnBox[],
  arrows: DrawnArrow[],
  given: Arrow[],
  budget: { left: number }
): boolean {
  const todo = given.map((a, i) => i).filter((i) => given[i].words)
  const placed: Rect[] = []
  const go = (k: number): boolean => {
    if (k === todo.length) return true
    const i = todo[k]
    const text = given[i].words!
    const w = Math.ceil(pxOf(text))
    const a = arrows[i]
    const v = sub(a.tip, a.start)
    const l = len(v) || 1
    // D29's ten places, the farthest from every other arrow first (up to OWN_ARROW), so the words read as this arrow's.
    const places: Rect[] = []
    for (const t of PLACES)
      for (const side of [1, -1]) {
        const n = { x: (-v.y / l) * side, y: (v.x / l) * side }
        const off =
          (Math.abs(n.x) * w) / 2 +
          (Math.abs(n.y) * WORDS_H) / 2 +
          WORDS_CLEAR +
          0.5
        const cx = a.start.x + v.x * t + n.x * off
        const cy = a.start.y + v.y * t + n.y * off
        places.push({ x: cx - w / 2, y: cy - WORDS_H / 2, w, h: WORDS_H })
      }
    const others = arrows.filter((o) => o !== a)
    const room = (r: Rect) =>
      Math.min(
        OWN_ARROW,
        ...others.flatMap((o) => {
          const [s, e] = lineOf(o)
          return [distSegRect(s, e, r), distRectTriangle(r, o.head)]
        })
      )
    const ordered = places
      .map((r, i) => ({ r, i, room: room(r) }))
      .sort((x, y) => y.room - x.room || x.i - y.i)
      .map((x) => x.r)
    for (const r of ordered) {
      if (budget.left <= 0) throw new OutOfTries()
      budget.left--
      if (r.x < 0 || r.x + r.w > CANVAS_W) continue
      if (
        !wordsClear(r, boxes, arrows) ||
        placed.some((o) => rectsMeet(r, o, 1))
      )
        continue
      placed.push(r)
      a.words = { ...r, text }
      if (go(k + 1)) return true
      placed.pop()
      delete a.words
    }
    return false
  }
  return go(0)
}

// --- the whole -------------------------------------------------------------------

function finish(
  boxes: DrawnBox[],
  arrows: DrawnArrow[],
  direction: Drawn["direction"],
  tries: number
): Drawn {
  const ys = [
    ...boxes.flatMap((b) => [b.y, b.y + b.h]),
    ...arrows.flatMap((a) => [
      a.start.y,
      a.tip.y,
      ...a.head.map((p) => p.y),
      ...(a.words ? [a.words.y, a.words.y + a.words.h] : []),
    ]),
  ]
  const top = Math.min(...ys) - MARGIN
  const dy = -top
  const mv = (p: Pt): Pt => ({ x: p.x, y: p.y + dy })
  return {
    kind: "drawn",
    width: CANVAS_W,
    height: Math.max(...ys) + MARGIN + dy,
    direction,
    boxes: boxes.map((b) => ({ ...b, y: b.y + dy })),
    arrows: arrows.map((a) => ({
      ...a,
      start: mv(a.start),
      tip: mv(a.tip),
      head: a.head.map(mv) as [Pt, Pt, Pt],
      ...(a.words ? { words: { ...a.words, y: a.words.y + dy } } : {}),
    })),
    tries,
  }
}

/** Checks that need no words on arrows, cheapest first. */
const BEFORE_WORDS: Rule[] = [
  "inside",
  "boxes-overlap",
  "words-leave-box",
  "arrow-too-short",
  "arrow-crosses-box",
  "arrow-lies-on-arrow",
]

/**
 * Tests only: the app never passes these. Unset, the layout is the app's.
 * (D142, D146, D147)
 */
export interface TestOptions {
  /** D142's gap; the app's is SAME_LAYER_GAP. */
  sameLayerGap?: number
  /** `main`'s arrow-too-short, from the start to the tip (before D141). */
  headCounted?: boolean
  /** false leaves out D143's last try. */
  lowerSingles?: boolean
  /** Replaces D144's `overTwo`. */
  overTwo?: typeof overTwo
  /** Replaces D145's `facing`. */
  facing?: typeof facing
}

/**
 * plan, Diagrams: tries left to right, then top to bottom, in 340 px, and takes
 * the first layout that passes every check; otherwise the description shows.
 * D144's layout is tried before the others, and D143's after them.
 */
export function layoutDiagram(
  d: DiagramInput,
  opts: {
    maxTries?: number
    trace?: (why: string) => void
    test?: TestOptions
  } = {}
): Layout {
  const t = opts.test ?? {}
  const gap = t.sameLayerGap ?? SAME_LAYER_GAP
  const face = t.facing ?? facing
  const budget = { left: opts.maxTries ?? MAX_TRIES }
  const used = () => (opts.maxTries ?? MAX_TRIES) - budget.left
  const no = (reason: NotDrawn["reason"]): NotDrawn => ({
    kind: "description",
    reason,
    tries: used(),
  })
  const passes = (r: Rule, p: Drawn) =>
    r === "arrow-too-short" && t.headCounted
      ? p.arrows.every((a) => len(sub(a.tip, a.start)) >= MIN_ARROW)
      : ruleChecks[r](p)

  // D30: shown without trying a layout.
  if (
    d.boxes.some(
      (b) =>
        widthOf(b.words) > BOX_WORDS ||
        (b.small && widthOf(b.small.words) > SMALL_WORDS)
    ) ||
    d.arrows.some((a) => a.words && widthOf(a.words) > BOX_WORDS)
  )
    return no("words-too-wide")
  if (d.arrows.some((a) => a.from === a.to)) return no("arrow-to-itself")
  const pairs = new Set(d.arrows.map((a) => `${a.from}\u0000${a.to}`))
  if (pairs.size < d.arrows.length) return no("same-arrow-twice")

  const units = new Map(d.boxes.map((b) => [b.id, unitOf(b)]))
  const ids = d.boxes.map((b) => b.id)

  /** One order: placed, its small boxes turned (D145), its arrows drawn and checked. */
  const attempt = (
    dir: Drawn["direction"],
    o: string[][],
    lowerSingles = false
  ): Drawn | null => {
    const first =
      dir === "LR"
        ? placeLR(o, units, d.arrows, gap, lowerSingles)
        : placeTB(o, units, d.arrows, gap)
    if (!first) {
      opts.trace?.(`${dir} ${JSON.stringify(o)}: too wide`)
      return null
    }
    const placed = face(first, d.arrows)
    for (const sides of ["facing", "crowded", "exit"] as const) {
      const arrows = drawArrows(placed, d.arrows, dir, sides)
      const probe: Drawn = {
        kind: "drawn",
        width: CANVAS_W,
        height: 0,
        direction: dir,
        boxes: placed.boxes,
        arrows,
        tries: 0,
      }
      const broken = BEFORE_WORDS.find((r) => !passes(r, probe))
      if (broken) {
        opts.trace?.(`${dir} ${JSON.stringify(o)}: ${broken}`)
        continue
      }
      if (!placeWords(placed.boxes, arrows, d.arrows, budget)) {
        opts.trace?.(`${dir} ${JSON.stringify(o)}: arrow-words-touch`)
        continue
      }
      return finish(placed.boxes, arrows, dir, used())
    }
    return null
  }

  try {
    // D144: one box over two, first.
    for (const o of (t.overTwo ?? overTwo)(ids, d.arrows)) {
      const r = attempt("TB", o)
      if (r) return r
    }
    // plan: boxes without any arrow stand in one column, in the order given.
    // That needs no branch of its own: with no arrows every box has rank 0, so
    // LR puts them all in one column, and with no crossings the tutor's order
    // wins.
    const tried = new Set<string>()
    for (const dir of ["LR", "TB"] as const)
      for (const ranks of [longestRanks, shortestRanks, distanceRanks]) {
        const layers = layersOf(ids, ranks(ids, d.arrows))
        const key = dir + JSON.stringify(layers)
        if (tried.has(key)) continue
        tried.add(key)
        for (const o of ordersOf(layers, d.arrows)) {
          const r = attempt(dir, o)
          if (r) return r
        }
      }
    // D143: last, left to right with each column of one box half a place lower.
    if (t.lowerSingles ?? true)
      for (const ranks of [longestRanks, shortestRanks, distanceRanks]) {
        const layers = layersOf(ids, ranks(ids, d.arrows))
        const key = "LR-lower" + JSON.stringify(layers)
        if (tried.has(key)) continue
        tried.add(key)
        if (layers.length < 2 || !layers.some((l) => l.length === 1)) continue
        for (const o of ordersOf(layers, d.arrows)) {
          const r = attempt("LR", o, true)
          if (r) return r
        }
      }
  } catch (e) {
    if (e instanceof OutOfTries) return no("too-many-tries")
    throw e
  }
  return no("no-layout")
}
