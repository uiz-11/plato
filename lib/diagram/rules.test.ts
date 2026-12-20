import { describe, expect, it } from "vitest"

import type { Fixture } from "./fixtures"
import {
  FACING,
  FACING_MIRROR,
  NAMED,
  NOT_OVER_TWO,
  OVER_TWO,
  OVER_TWO_MIRROR,
  OVER_TWO_TOO_WIDE,
  RULE_FIXTURES,
  madeUp,
  shape,
  shapes,
} from "./fixtures"
import {
  BOX_H,
  CANVAS_W,
  MIN_ARROW,
  SAME_LAYER_GAP,
  brokenRules,
  facing,
  layoutDiagram,
  lineOf,
  overTwo,
  type Drawn,
  type DrawnArrow,
  type DrawnBox,
  type Layout,
  type Placed,
} from "./layout"

// v2 T014: an arrow's line without its head (D141), the space between
// neighbours (D142), the last try (D143), one box over two (D144) and a small
// box that faces its arrows (D145), each on made-up diagrams (D147).

const drawn = (l: Layout): Drawn => {
  if (l.kind !== "drawn") throw new Error(`not drawn: ${l.reason}`)
  return l
}
const lineLength = (a: DrawnArrow) => {
  const [s, e] = lineOf(a)
  return Math.hypot(e.x - s.x, e.y - s.y)
}
const mainOf = (d: Drawn, id: string) =>
  d.boxes.find((b) => b.id === id && !b.small)!
const smallOf = (d: Drawn, id: string) =>
  d.boxes.find((b) => b.id === id && b.small)!
/** Which side of its box a small box stands on. */
const sideOf = (d: Pick<Drawn, "boxes">, id: string) => {
  const m = d.boxes.find((b) => b.id === id && !b.small)!
  const s = d.boxes.find((b) => b.id === id && b.small)!
  return s.x < m.x ? "left" : "right"
}
const sides = (d: Pick<Drawn, "boxes">) =>
  Object.fromEntries(
    d.boxes.filter((b) => b.small).map((b) => [b.id, sideOf(d, b.id)])
  )
const noOverTwo = () => []
const noFacing = (p: Placed) => p

describe("D141: an arrow's line, without its head, is at least 20 px", () => {
  const box = (id: string, x: number): DrawnBox => ({
    id,
    words: id,
    small: false,
    x,
    y: 40,
    w: 60,
    h: 40,
  })
  /** A drawn arrow with a line `line` px long and a head `head` px long. */
  const at = (line: number, head: number): Drawn => {
    const start = { x: 65, y: 60 }
    const base = { x: start.x + line, y: 60 }
    const tip = { x: base.x + head, y: 60 }
    return {
      kind: "drawn",
      width: CANVAS_W,
      height: 120,
      direction: "LR",
      boxes: [box("a", 2), box("b", tip.x + 3)],
      arrows: [
        {
          from: "a",
          to: "b",
          start,
          tip,
          head: [tip, { x: base.x, y: 55 }, { x: base.x, y: 65 }],
        },
      ],
      tries: 0,
    }
  }

  it.each([9, 14])(
    "with a head %i px long, a line of 20.0 px passes and one of 19.9 px is refused",
    (head) => {
      expect(lineLength(at(20, head).arrows[0])).toBe(MIN_ARROW)
      expect(brokenRules(at(20, head))).toEqual([])
      expect(lineLength(at(19.9, head).arrows[0])).toBeCloseTo(19.9, 9)
      expect(brokenRules(at(19.9, head))).toEqual(["arrow-too-short"])
    }
  )
})

describe("D142: two boxes in one row or column joined by an arrow stand 35 px apart", () => {
  it("a row of two boxes, each with a small box facing the other: the line between them is 20.0 px and passes", () => {
    // 111 + 4 + 58 and 66 + 4 + 58 are 301 px, which leaves 35 px in 336.
    const d = drawn(
      layoutDiagram({
        boxes: [
          { id: "x", words: "istiod" },
          { id: "p", words: "Stock service", small: { words: "proxy" } },
          { id: "q", words: "Orders", small: { words: "proxy" } },
        ],
        arrows: [
          { from: "x", to: "p" },
          { from: "x", to: "q" },
          { from: "p", to: "q" },
        ],
      })
    )
    expect(brokenRules(d)).toEqual([])
    const p = smallOf(d, "p")
    const q = smallOf(d, "q")
    expect(p.y).toBe(q.y)
    expect(sideOf(d, "p")).toBe("right")
    expect(sideOf(d, "q")).toBe("left")
    expect(q.x - (p.x + p.w)).toBe(SAME_LAYER_GAP)
    const pq = d.arrows.find((a) => a.from === "p" && a.to === "q")!
    expect(lineLength(pq)).toBe(20)
  })

  it("two boxes in one column: the line between them is 20.0 px and passes; with the gap at 34 that column is not drawn", () => {
    const f = shape("circle", 3, 8, 0, false)
    const d = drawn(layoutDiagram(f))
    expect(brokenRules(d)).toEqual([])
    expect(d.direction).toBe("LR")
    const [b1, b2] = [mainOf(d, "b1"), mainOf(d, "b2")]
    expect(b1.x).toBe(b2.x)
    expect(b2.y - (b1.y + BOX_H)).toBe(SAME_LAYER_GAP)
    expect(
      lineLength(d.arrows.find((a) => a.from === "b1" && a.to === "b2")!)
    ).toBe(20)
    // At 34 px the line would be 19 px: that layout is refused, and another is drawn.
    const at34 = drawn(layoutDiagram(f, { test: { sameLayerGap: 34 } }))
    expect(at34.direction).toBe("TB")
    expect(mainOf(at34, "b1").y).toBe(mainOf(at34, "b2").y)
  })
})

describe("D143: the last try, with a column of one box half a place lower", () => {
  const STARS = [
    "out of 4, words 16, English",
    "out of 6, words 16, English",
    "in of 4, words 16, English",
    "in of 6, words 16, English",
    "out of 4, words 8, small 5, English",
    "out of 6, words 8, small 5, English",
    "in of 4, words 8, small 5, English",
    "in of 6, words 8, small 5, English",
  ]
  const all = shapes()

  it.each(STARS)(
    "%s is drawn by it, and every line is 20 px or more",
    (name) => {
      const f = all.find((x) => x.name === name)!
      const d = drawn(layoutDiagram(f))
      expect(brokenRules(d)).toEqual([])
      for (const a of d.arrows)
        expect(lineLength(a)).toBeGreaterThanOrEqual(MIN_ARROW)
      // The star's own box stands alone in its column, between two of the next.
      expect(d.direction).toBe("LR")
      const centre = mainOf(d, "b0")
      const next = d.boxes.filter((b) => b.id !== "b0" && !b.small)
      const midY = centre.y + BOX_H / 2
      const mids = next.map((b) => b.y + BOX_H / 2)
      expect(mids.some((y) => y < midY)).toBe(true)
      expect(mids.some((y) => y > midY)).toBe(true)
      expect(mids).not.toContain(midY)
      // Without the last try it is not drawn.
      expect(layoutDiagram(f, { test: { lowerSingles: false } }).kind).toBe(
        "description"
      )
    }
  )

  it("none of the 68 chains, stars and circles is lost", () => {
    for (const f of all) expect(layoutDiagram(f).kind, f.name).toBe("drawn")
  })
})

describe("D144: one box over two", () => {
  /** X stands one row above A and B, which stand in one row, `left` at once on the left of `right`. */
  const over = (d: Drawn, x: string, left: string, right: string): boolean => {
    if (d.direction !== "TB") return false
    const X = mainOf(d, x)
    const L = mainOf(d, left)
    const R = mainOf(d, right)
    const rows = [...new Set(d.boxes.map((b) => b.y))].sort((a, b) => a - b)
    const row = d.boxes
      .filter((b) => !b.small && b.y === L.y)
      .sort((a, b) => a.x - b.x)
      .map((b) => b.id)
    return (
      L.y === R.y &&
      rows.indexOf(L.y) === rows.indexOf(X.y) + 1 &&
      row.indexOf(right) === row.indexOf(left) + 1
    )
  }

  it.each([OVER_TWO, OVER_TWO_MIRROR].map((f) => [f.name, f] as const))(
    "%s: Billing stands over Auth and Logs, Auth, which the arrow between them leaves, at once on the left",
    (_, f) => {
      const d = drawn(layoutDiagram(f))
      expect(brokenRules(d)).toEqual([])
      expect(over(d, "x", "p", "q")).toBe(true)
      // Without the rule (or with it tried last) another layout draws it.
      const without = drawn(layoutDiagram(f, { test: { overTwo: noOverTwo } }))
      expect(over(without, "x", "p", "q")).toBe(false)
    }
  )

  it("with arrows both ways between the two, the first of them in the tutor's order stands on the left", () => {
    const f = {
      boxes: OVER_TWO.boxes,
      arrows: [...OVER_TWO.arrows, { from: "q", to: "p" }],
    }
    const ids = (bs: Fixture["boxes"]) => bs.map((b) => b.id)
    for (const o of overTwo(ids(f.boxes), f.arrows))
      expect(o.find((l) => l.includes("p"))).toEqual(
        expect.arrayContaining(["p", "q"])
      )
    const leftOf = (bs: Fixture["boxes"]) =>
      overTwo(ids(bs), f.arrows).map((o) => {
        const l = o.find((x) => x.includes("p"))!
        return l[
          l.indexOf("p") < l.indexOf("q") ? l.indexOf("p") : l.indexOf("q")
        ]
      })
    expect(new Set(leftOf(f.boxes))).toEqual(new Set(["p"]))
    expect(new Set(leftOf(OVER_TWO_MIRROR.boxes))).toEqual(new Set(["q"]))
  })

  it("each box that qualifies is tried, in the tutor's order", () => {
    // y over a and b, a on the left; x over c and d, d on the left.
    const ids = ["y", "a", "b", "x", "c", "d"]
    const arrows = [
      { from: "y", to: "a" },
      { from: "y", to: "b" },
      { from: "a", to: "b" },
      { from: "x", to: "c" },
      { from: "x", to: "d" },
      { from: "d", to: "c" },
    ]
    const orders = overTwo(ids, arrows)
    const atOnceLeft = (o: string[][], l: string, r: string) =>
      o.some((row) => row.includes(l) && row.indexOf(r) === row.indexOf(l) + 1)
    const firstX = orders.findIndex(
      (o) => !atOnceLeft(o, "a", "b") && atOnceLeft(o, "d", "c")
    )
    expect(firstX).toBeGreaterThan(0)
    for (const o of orders.slice(0, firstX))
      expect(atOnceLeft(o, "a", "b")).toBe(true)
    for (const o of orders.slice(firstX))
      expect(atOnceLeft(o, "d", "c")).toBe(true)
  })

  it("a diagram it cannot draw is drawn by another layout, not as text", () => {
    const f = OVER_TWO_TOO_WIDE
    expect(
      overTwo(
        f.boxes.map((b) => b.id),
        f.arrows
      ).length
    ).toBeGreaterThan(0)
    const d = drawn(layoutDiagram(f))
    expect(brokenRules(d)).toEqual([])
    expect(over(d, "x", "p", "q")).toBe(false)
  })

  it.each(NOT_OVER_TWO.map((f) => [f.name, f] as const))(
    "does not apply: %s",
    (_, f) => {
      // Billing (x) is never the box over two; with two arrows into it, Auth
      // (two arrows out, to Billing and Logs, which are joined) is.
      for (const o of overTwo(
        f.boxes.map((b) => b.id),
        f.arrows
      )) {
        const i = o.findIndex((l) => l.includes("x"))
        expect(o[i + 1] ?? []).not.toEqual(expect.arrayContaining(["p", "q"]))
      }
      if (f.name !== "Two arrows into a box")
        expect(
          overTwo(
            f.boxes.map((b) => b.id),
            f.arrows
          )
        ).toEqual([])
      expect(layoutDiagram(f).kind).toBe("drawn")
    }
  )
})

describe("D145: a small box faces its arrows", () => {
  it.each([
    [FACING.name, FACING, { b: "right", c: "left" }],
    [FACING_MIRROR.name, FACING_MIRROR, { b: "left", c: "right" }],
  ] as const)(
    "%s is drawn top to bottom with each proxy facing the other",
    (_, f, want) => {
      const d = drawn(layoutDiagram(f))
      expect(brokenRules(d)).toEqual([])
      expect(d.direction).toBe("TB")
      expect(sides(d)).toEqual(want)
      // Each proxy is on the side of the other box, as the rule counts it.
      const centre = (id: string) => {
        const bs = d.boxes.filter((b) => b.id === id)
        const x0 = Math.min(...bs.map((b) => b.x))
        const x1 = Math.max(...bs.map((b) => b.x + b.w))
        return (x0 + x1) / 2
      }
      expect(centre("c") > centre("b") ? "right" : "left").toBe(want.b)
      // Without the rule, `main`'s side is not the rule's.
      const without = drawn(layoutDiagram(f, { test: { facing: noFacing } }))
      expect(sides(without)).not.toEqual(want)
    }
  )

  /** A box with a small box at (100, 100), and boxes around it. */
  const placed = (smallLeft: boolean, others: [string, number, number][]) => {
    const main: DrawnBox = {
      id: "m",
      words: "Main",
      small: false,
      x: smallLeft ? 162 : 100,
      y: 100,
      w: 58,
      h: 40,
    }
    const small: DrawnBox = {
      id: "m",
      words: "proxy",
      small: true,
      x: smallLeft ? 100 : 162,
      y: 100,
      w: 58,
      h: 40,
    }
    const boxes: DrawnBox[] = [main, small]
    const anchor = new Map<string, DrawnBox>([["m", small]])
    for (const [id, x, y] of others) {
      const b: DrawnBox = { id, words: id, small: false, x, y, w: 44, h: 40 }
      boxes.push(b)
      anchor.set(id, b)
    }
    return { boxes, anchor } satisfies Placed
  }
  // The unit spans 100 to 220, its centre at 160.
  const left: [string, number, number] = ["l", 0, 100]
  const right: [string, number, number] = ["r", 280, 100]
  const above: [string, number, number] = ["u", 138, 0]
  const to = (...ids: string[]) => ids.map((id) => ({ from: "m", to: id }))

  it("more ends on one side put it on that side, in or out", () => {
    for (const was of [true, false]) {
      expect(sideOf(facing(placed(was, [left]), to("l")), "m")).toBe("left")
      expect(
        sideOf(
          facing(placed(was, [right, left]), [
            { from: "r", to: "m" },
            { from: "m", to: "r" },
            { from: "l", to: "m" },
          ]),
          "m"
        )
      ).toBe("right")
    }
  })

  it("equal, none, or straight above keeps the side it was placed on", () => {
    for (const was of [true, false]) {
      const keep = was ? "left" : "right"
      expect(
        sideOf(facing(placed(was, [left, right]), to("l", "r")), "m")
      ).toBe(keep)
      expect(sideOf(facing(placed(was, [left]), []), "m")).toBe(keep)
      expect(sideOf(facing(placed(was, [above]), to("u")), "m")).toBe(keep)
    }
  })

  it("moves nothing but the box and its small box, inside the same span", () => {
    const p = placed(false, [left, above])
    const q = facing(p, to("l"))
    const span = (bs: DrawnBox[]) => {
      const m = bs.filter((b) => b.id === "m")
      return [
        Math.min(...m.map((b) => b.x)),
        Math.max(...m.map((b) => b.x + b.w)),
      ]
    }
    expect(span(q.boxes)).toEqual(span(p.boxes))
    expect(q.boxes.filter((b) => b.id !== "m")).toEqual(
      p.boxes.filter((b) => b.id !== "m")
    )
    expect(q.anchor.get("m")).toBe(q.boxes.find((b) => b.id === "m" && b.small))
  })

  it("applied to its own result, changes no side", () => {
    const list = [...NAMED, ...shapes(), ...RULE_FIXTURES, ...madeUp()]
    let n = 0
    for (const f of list) {
      const d = layoutDiagram(f)
      if (d.kind !== "drawn" || !d.boxes.some((b) => b.small)) continue
      n++
      const anchor = new Map<string, DrawnBox>()
      for (const b of d.boxes)
        if (b.small || !anchor.has(b.id)) anchor.set(b.id, b)
      const again = facing({ boxes: d.boxes, anchor }, f.arrows)
      expect(sides(again), f.name).toEqual(sides(d))
    }
    expect(n).toBeGreaterThan(300)
  })
})

describe("F15 as the wireframes draw it (T014 Verify)", () => {
  it("istiod above, Orders and Maps in one row, the proxies facing at one height, the arrow between them 20 px or more", () => {
    const d = drawn(layoutDiagram(NAMED.find((f) => f.name === "F15")!))
    expect(brokenRules(d)).toEqual([])
    const [i, o, m] = ["i", "o", "m"].map((id) => mainOf(d, id))
    expect(i.y + BOX_H).toBeLessThan(o.y)
    expect(o.y).toBe(m.y)
    expect(o.x).toBeLessThan(m.x)
    expect(sideOf(d, "o")).toBe("right")
    expect(sideOf(d, "m")).toBe("left")
    const [po, pm] = [smallOf(d, "o"), smallOf(d, "m")]
    expect(Math.abs(po.y + po.h / 2 - (pm.y + pm.h / 2))).toBeLessThanOrEqual(
      0.5
    )
    const om = d.arrows.find((a) => a.from === "o" && a.to === "m")!
    expect(lineLength(om)).toBeGreaterThanOrEqual(MIN_ARROW)
  })
})
