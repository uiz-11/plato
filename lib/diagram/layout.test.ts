import { describe, expect, it } from "vitest"

import {
  MADE_UP_SEED,
  NAMED,
  SLOW,
  madeUp,
  shapes,
  type Fixture,
} from "./fixtures"
import {
  BOX_H,
  CANVAS_W,
  HEAD_LEN,
  HEAD_W,
  MAX_TRIES,
  MIN_ARROW,
  RULES,
  WORDS_CLEAR,
  brokenRules,
  distSegRect,
  headOf,
  layoutDiagram,
  lineOf,
  type DrawnArrow,
  type DrawnBox,
  type Drawn,
  type Layout,
  type Pt,
  type Rule,
} from "./layout"

const drawn = (l: Layout): Drawn => {
  if (l.kind !== "drawn") throw new Error(`not drawn: ${l.reason}`)
  return l
}
const named = (name: string): Fixture => NAMED.find((f) => f.name === name)!
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const headWidth = (a: DrawnArrow) => dist(a.head[1], a.head[2])

describe("the named diagrams (T003 Verify)", () => {
  it.each(NAMED.map((f) => [f.name, f] as const))(
    "%s is drawn and passes every check",
    (_, f) => {
      const d = drawn(layoutDiagram(f))
      expect(brokenRules(d)).toEqual([])
      expect(d.width).toBe(CANVAS_W)
      // Every box and small box is there, with its words and look.
      for (const b of f.boxes) {
        expect(d.boxes.find((x) => x.id === b.id && !x.small)).toMatchObject({
          words: b.words,
          look: b.look,
        })
        if (b.small)
          expect(d.boxes.find((x) => x.id === b.id && x.small)).toMatchObject({
            words: b.small.words,
            look: b.small.look,
          })
      }
      expect(d.arrows.map((a) => [a.from, a.to, a.words?.text])).toEqual(
        f.arrows.map((a) => [a.from, a.to, a.words])
      )
    }
  )

  it("F15 has its words on the arrow from istiod to Orders", () => {
    const d = drawn(layoutDiagram(named("F15")))
    expect(
      d.arrows.find((a) => a.from === "i" && a.to === "o")?.words?.text
    ).toBe("rules")
  })

  it("D79: F15's rules stand nearer its own arrow, and 24 px or more from the other", () => {
    const d = drawn(layoutDiagram(named("F15")))
    const own = d.arrows.find((a) => a.from === "i" && a.to === "o")!
    const other = d.arrows.find((a) => a.from === "i" && a.to === "m")!
    const from = (a: DrawnArrow) => {
      const [s, e] = lineOf(a)
      return Math.min(
        distSegRect(s, e, own.words!),
        ...a.head.map((p, i) => distSegRect(p, a.head[(i + 1) % 3], own.words!))
      )
    }
    expect(from(own)).toBeLessThan(from(other))
    expect(from(other)).toBeGreaterThanOrEqual(24)
  })

  it("an arrow to a box with a small one starts or ends at the small one (F10)", () => {
    const d = drawn(layoutDiagram(named("F10")))
    for (const a of d.arrows) {
      const from = d.boxes.find((b) => b.id === a.from && b.small)!
      const to = d.boxes.find((b) => b.id === a.to && b.small)!
      const near = (p: Pt, b: DrawnBox) => distSegRect(p, p, b)
      expect(near(a.start, from)).toBeCloseTo(3)
      expect(near(a.tip, to)).toBeCloseTo(3)
    }
  })

  it("F16, with no arrows, stands in one column in the order given", () => {
    const f = named("F16")
    const d = drawn(layoutDiagram(f))
    const main = f.boxes.map((b) =>
      d.boxes.find((x) => x.id === b.id && !x.small)!
    )
    expect(new Set(main.map((b) => b.x)).size).toBe(1)
    for (let i = 1; i < main.length; i++)
      expect(main[i].y).toBeGreaterThanOrEqual(main[i - 1].y + BOX_H)
  })

  it("D29: in Trial 3 the words keep 3 px from every line and every head", () => {
    const d = drawn(layoutDiagram(named("Trial 3")))
    for (const a of d.arrows.filter((x) => x.words))
      for (const o of d.arrows) {
        const [s, e] = lineOf(o)
        expect(distSegRect(s, e, a.words!)).toBeGreaterThanOrEqual(WORDS_CLEAR)
        for (let i = 0; i < 3; i++)
          expect(
            distSegRect(o.head[i], o.head[(i + 1) % 3], a.words!)
          ).toBeGreaterThanOrEqual(WORDS_CLEAR)
      }
  })

  it("D27: the same diagram always gives the same picture", () => {
    for (const f of NAMED)
      expect(layoutDiagram(f)).toEqual(layoutDiagram(structuredClone(f)))
  })
})

describe("chains, stars and circles (T003 Verify, D27)", () => {
  const all = shapes()
  it("has every one the task and D27 name", () => {
    // 3 kinds x 5 sizes x 2 languages x 2 widths, and circles of 3 to 6 in 2 languages.
    expect(all).toHaveLength(60 + 8)
  })
  it.each(all.map((f) => [f.name, f] as const))(
    "%s is drawn and passes every check",
    (_, f) => {
      expect(brokenRules(drawn(layoutDiagram(f)))).toEqual([])
    }
  )

  it.each([
    ["English", "Phone", "Server"],
    ["Chinese", "点餐程序订单记录", "厨房程序库存记录"],
  ])(
    "there and back between two boxes is two arrows side by side (%s)",
    (_, x, y) => {
      const d = drawn(
        layoutDiagram({
          boxes: [
            { id: "a", words: x },
            { id: "b", words: y },
          ],
          arrows: [
            { from: "a", to: "b" },
            { from: "b", to: "a" },
          ],
        })
      )
      const [ab, ba] = d.arrows
      expect(brokenRules(d)).toEqual([])
      // Parallel, 10 px apart, pointing opposite ways.
      expect(dist(ab.start, ba.tip)).toBeCloseTo(10)
      expect(dist(ab.tip, ba.start)).toBeCloseTo(10)
      expect(Math.sign(ab.tip.x - ab.start.x)).toBe(
        -Math.sign(ba.tip.x - ba.start.x)
      )
    }
  )
})

describe("the 1,000 made-up diagrams (T003 Verify, D31)", () => {
  const list = madeUp(MADE_UP_SEED)
  const results = list.map((f) => ({ f, l: layoutDiagram(f) }))
  const kinds = {
    "with words on arrows": {
      of: (f: (typeof list)[0]) => f.withWords,
      made: 380,
      drawn: 280,
    },
    "with small boxes": {
      of: (f: (typeof list)[0]) => f.withSmall,
      made: 420,
      drawn: 320,
    },
    "of 6 boxes": {
      of: (f: (typeof list)[0]) => f.size === 6,
      made: 200,
      drawn: 100,
    },
  }

  it("are 200 of each size from 2 to 6", () => {
    expect(list).toHaveLength(1000)
    for (let n = 2; n <= 6; n++)
      expect(list.filter((f) => f.size === n)).toHaveLength(200)
  })

  it("are each drawn and pass every check, or show their description", () => {
    for (const { l } of results) {
      if (l.kind === "drawn") expect(brokenRules(l)).toEqual([])
      else expect(["no-layout", "too-many-tries"]).toContain(l.reason)
    }
  })

  it("draw at least 80 %, and each kind at least its floor", () => {
    const share = results.filter((r) => r.l.kind === "drawn").length
    const lines = [
      `made-up diagrams drawn: ${share} of 1000 (${(share / 10).toFixed(1)} %)`,
    ]
    for (const [name, k] of Object.entries(kinds)) {
      const of = results.filter((r) => k.of(r.f))
      const d = of.filter((r) => r.l.kind === "drawn").length
      lines.push(`  ${name}: ${of.length} made, ${d} drawn`)
      expect(of.length, `${name} made`).toBeGreaterThanOrEqual(k.made)
      expect(d, `${name} drawn`).toBeGreaterThanOrEqual(k.drawn)
    }
    process.stderr.write(lines.join("\n") + "\n")
    expect(share).toBeGreaterThanOrEqual(800)
  })

  it("made-up 500 is drawn: its arrows leave each box on the side the line between the centres crosses", () => {
    // Neither facing sides nor moving crowded ends fits it; seven of seed
    // 2026's drawings, and 47 across seeds 1 to 5 and 2026, need this.
    const f = list.find((x) => x.name === "made-up 500")!
    expect(brokenRules(drawn(layoutDiagram(f)))).toEqual([])
  })
})

describe("the checks (plan: Diagrams; D28, D29)", () => {
  // Two boxes and an arrow with words, drawn by hand, which passes every check.
  const A: DrawnBox = {
    id: "a",
    words: "A",
    small: false,
    x: 2,
    y: 40,
    w: 60,
    h: 40,
  }
  const B: DrawnBox = {
    id: "b",
    words: "B",
    small: false,
    x: 240,
    y: 40,
    w: 60,
    h: 40,
  }
  const arrow = (
    from: Pt,
    to: Pt,
    words?: DrawnArrow["words"]
  ): DrawnArrow => ({
    from: "a",
    to: "b",
    start: from,
    tip: to,
    head: headOf(from, to),
    ...(words ? { words } : {}),
  })
  const base = (): Drawn => ({
    kind: "drawn",
    width: CANVAS_W,
    height: 120,
    direction: "LR",
    boxes: [A, B].map((b) => ({ ...b })),
    arrows: [
      arrow(
        { x: 65, y: 60 },
        { x: 237, y: 60 },
        { x: 120, y: 36, w: 40, h: 19, text: "asks" }
      ),
    ],
    tries: 0,
  })

  it("passes the base layout", () => {
    expect(brokenRules(base())).toEqual([])
  })

  const breaks: Record<Rule, (d: Drawn) => void> = {
    inside: (d) =>
      d.boxes.push({
        id: "c",
        words: "",
        small: false,
        x: 300,
        y: 100,
        w: 60,
        h: 20,
      }),
    "boxes-overlap": (d) =>
      d.boxes.push({
        id: "c",
        words: "",
        small: false,
        x: 240,
        y: 70,
        w: 60,
        h: 40,
      }),
    "words-leave-box": (d) => (d.boxes[0].words = "nnnnnnnnnn"),
    "arrow-crosses-box": (d) =>
      d.boxes.push({
        id: "c",
        words: "",
        small: false,
        x: 190,
        y: 55,
        w: 15,
        h: 10,
      }),
    "arrow-lies-on-arrow": (d) =>
      d.arrows.push(arrow({ x: 65, y: 63 }, { x: 237, y: 63 })),
    "arrow-words-touch": (d) =>
      (d.arrows[0].words = { x: 120, y: 42, w: 40, h: 19, text: "asks" }),
    "arrow-too-short": (d) => {
      d.boxes[1].x = 80
      d.arrows = [arrow({ x: 65, y: 60 }, { x: 77, y: 60 })]
    },
  }

  it("names a layout-breaking change for every rule", () => {
    expect(Object.keys(breaks).sort()).toEqual([...RULES].sort())
  })

  it.each(RULES)("refuses a layout that breaks only %s", (rule) => {
    const d = base()
    breaks[rule](d)
    expect(brokenRules(d)).toEqual([rule])
  })

  it("an arrow is at least 20 px long", () => {
    // T014, D141: its line, the head not counted.
    const d = base()
    d.boxes[1].x = 65 + MIN_ARROW + HEAD_LEN + 3
    d.arrows = [
      arrow({ x: 65, y: 60 }, { x: 65 + MIN_ARROW + HEAD_LEN, y: 60 }),
    ]
    expect(brokenRules(d)).toEqual([])
  })

  // D28: two arrows may cross only at more than about 42°.
  const crossing = (deg: number): Drawn => {
    const d = base()
    d.arrows = [arrow({ x: 70, y: 100 }, { x: 230, y: 100 })]
    const r = (deg * Math.PI) / 180
    const c = { x: 150, y: 100 }
    const half = 60
    d.arrows.push(
      arrow(
        { x: c.x - half * Math.cos(r), y: c.y - half * Math.sin(r) },
        { x: c.x + half * Math.cos(r), y: c.y + half * Math.sin(r) }
      )
    )
    d.boxes = [
      { ...A, y: 0 },
      { ...B, y: 0 },
    ]
    d.height = 200
    return d
  }
  it("D28: two arrows crossing at 45° are fine, at 40° one lies on the other", () => {
    expect(brokenRules(crossing(45))).toEqual([])
    expect(brokenRules(crossing(40))).toEqual(["arrow-lies-on-arrow"])
  })
})

describe("arrows at one side of a box (D28)", () => {
  const star = (n: number) =>
    drawn(
      layoutDiagram({
        boxes: Array.from({ length: n }, (_, i) => ({
          id: `b${i}`,
          words: "nnnn",
        })),
        arrows: Array.from({ length: n - 1 }, (_, i) => ({
          from: `b${i + 1}`,
          to: "b0",
        })),
      })
    )
  const tipsAtTarget = (d: Drawn) =>
    d.arrows.map((a) => a.tip).sort((p, q) => p.y - q.y)

  it("are spread 10 px apart, in the order of the boxes they come from", () => {
    const d = star(3)
    const tips = tipsAtTarget(d)
    expect(tips[0].x).toBeCloseTo(tips[1].x)
    expect(tips[1].y - tips[0].y).toBeCloseTo(10)
    // The higher box's arrow ends higher.
    const from = (p: Pt) =>
      d.boxes.find((b) => b.id === d.arrows.find((a) => a.tip === p)!.from)!
    expect(from(tips[0]).y).toBeLessThan(from(tips[1]).y)
    for (const a of d.arrows) expect(headWidth(a)).toBeCloseTo(HEAD_W)
  })

  it("five arrows at a side 40 px long are 8 px apart, with heads 8 px wide", () => {
    const d = star(6)
    const tips = tipsAtTarget(d)
    expect(new Set(tips.map((t) => t.x)).size).toBe(1)
    for (let i = 1; i < 5; i++) expect(tips[i].y - tips[i - 1].y).toBeCloseTo(8)
    for (const a of d.arrows) expect(headWidth(a)).toBeCloseTo(8)
    expect(brokenRules(d)).toEqual([])
  })
})

describe("the description shows (D30)", () => {
  const two = (a: string, b: string, more: object = {}) => ({
    boxes: [
      { id: "a", words: a },
      { id: "b", words: b },
    ],
    arrows: [{ from: "a", to: "b" }],
    ...more,
  })

  it.each([
    ["a box's words over 16", two("n".repeat(17), "b")],
    ["a box's Chinese words over 16", two("订".repeat(8) + "a", "b")],
    [
      "a small box's words over 8",
      {
        ...two("a", "b"),
        boxes: [
          { id: "a", words: "a", small: { words: "nnnnnnnnn" } },
          { id: "b", words: "b" },
        ],
      },
    ],
    [
      "an arrow's words over 16",
      {
        ...two("a", "b"),
        arrows: [{ from: "a", to: "b", words: "n".repeat(17) }],
      },
    ],
  ])("without trying a layout, when %s", (_, d) => {
    expect(layoutDiagram(d)).toEqual({
      kind: "description",
      reason: "words-too-wide",
      tries: 0,
    })
  })

  it.each([
    ["a box's words exactly 16", two("订".repeat(8), "b")],
    [
      "a small box's words exactly 8",
      {
        ...two("a", "b"),
        boxes: [
          { id: "a", words: "a", small: { words: "订".repeat(4) } },
          { id: "b", words: "b" },
        ],
      },
    ],
    [
      "an arrow's words exactly 16",
      {
        ...two("a", "b"),
        arrows: [{ from: "a", to: "b", words: "订单".repeat(4) }],
      },
    ],
  ])("does not for %s", (_, d) => {
    expect(layoutDiagram(d).kind).toBe("drawn")
  })

  it("for an arrow from a box to itself, and for two arrows with the same start and end", () => {
    expect(
      layoutDiagram({ ...two("a", "b"), arrows: [{ from: "a", to: "a" }] })
    ).toMatchObject({
      kind: "description",
      reason: "arrow-to-itself",
      tries: 0,
    })
    expect(
      layoutDiagram({
        ...two("a", "b"),
        arrows: [
          { from: "a", to: "b" },
          { from: "a", to: "b", words: "again" },
        ],
      })
    ).toMatchObject({
      kind: "description",
      reason: "same-arrow-twice",
      tries: 0,
    })
  })

  it("a diagram that needs N tries is drawn with a limit of N and not with N − 1", () => {
    const f = named("Trial 4")
    const n = drawn(layoutDiagram(f, { maxTries: 1_000_000 })).tries
    expect(n).toBeGreaterThan(1)
    expect(layoutDiagram(f, { maxTries: n })).toMatchObject({
      kind: "drawn",
      tries: n,
    })
    expect(layoutDiagram(f, { maxTries: n - 1 })).toMatchObject({
      kind: "description",
      reason: "too-many-tries",
    })
  })

  it("a diagram that needs more than 20,000 tries is drawn with a larger limit, and shows its description by default", () => {
    const big = drawn(layoutDiagram(SLOW, { maxTries: 10_000_000 }))
    expect(big.tries).toBeGreaterThan(MAX_TRIES)
    expect(brokenRules(big)).toEqual([])
    expect(layoutDiagram(SLOW)).toEqual({
      kind: "description",
      reason: "too-many-tries",
      tries: MAX_TRIES,
    })
  }, 60_000)
})
