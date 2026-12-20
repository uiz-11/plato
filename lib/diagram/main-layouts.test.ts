import { describe, expect, it } from "vitest"

import { NAMED, madeUp, shapes, type Fixture } from "./fixtures"
import {
  facing,
  layoutDiagram,
  lineOf,
  overTwo,
  type Drawn,
  type Layout,
  type TestOptions,
} from "./layout"
import saved from "./main-layouts.json"

// v2 T014 (D146): where `main` put every box before T014 changed the layout,
// written once and never written again by any code.

type SavedBox = { id: string; small: boolean; x: number; y: number; w: number }
type Saved =
  { direction: "LR" | "TB"; boxes: SavedBox[] } | { notDrawn: string }

const SAVED = Object.fromEntries(
  Object.entries(saved).filter(([k]) => !k.startsWith("_"))
) as Record<string, Saved>
/** The made-up diagrams of D31's seed that `main` did not draw. */
export const MAIN_MADE_UP_NOT_DRAWN = new Set(saved._madeUpNotDrawn)
const ALL: Fixture[] = [...NAMED, ...shapes()]

/** `main`'s layout: D142's gap at 32, the head counted, and no D143, D144 or D145. Tests only. */
export const AS_MAIN: TestOptions = {
  sameLayerGap: 32,
  headCounted: true,
  lowerSingles: false,
  overTwo: () => [],
  facing: (p) => p,
}

/** Each way `layout` differs from `s`, in words; none when every box is where it was. */
export function differences(s: Saved, layout: Layout): string[] {
  if ("notDrawn" in s)
    return layout.kind === "drawn" ? ["drawn, and was not"] : []
  if (layout.kind !== "drawn") return [`not drawn (${layout.reason})`]
  const out: string[] = []
  if (layout.direction !== s.direction)
    out.push(`direction ${layout.direction}, was ${s.direction}`)
  if (layout.boxes.length !== s.boxes.length)
    out.push(`${layout.boxes.length} boxes, were ${s.boxes.length}`)
  s.boxes.forEach((b, i) => {
    const d = layout.boxes[i]
    if (!d) return
    for (const k of ["id", "small", "x", "y", "w"] as const)
      if (d[k] !== b[k])
        out.push(`${b.id}${b.small ? " small" : ""} ${k} ${d[k]}, was ${b[k]}`)
  })
  return out
}

describe("main's layouts, saved (T014, D146)", () => {
  it("hold every named diagram and every chain, star and circle", () => {
    expect(Object.keys(SAVED).sort()).toEqual(ALL.map((f) => f.name).sort())
    expect(ALL).toHaveLength(77)
  })

  it("are found again by the comparison, box for box, to 0 px, drawn as main drew them", () => {
    for (const f of ALL)
      expect(
        differences(SAVED[f.name], layoutDiagram(f, { test: AS_MAIN })),
        f.name
      ).toEqual([])
  })

  it("name the made-up diagrams main did not draw, which are the ones it did not draw", () => {
    const not = madeUp().filter(
      (f) => layoutDiagram(f, { test: AS_MAIN }).kind !== "drawn"
    )
    expect(not.map((f) => f.name)).toEqual([...MAIN_MADE_UP_NOT_DRAWN])
    expect(not).toHaveLength(134)
  }, 60_000)

  it("a box moved by 1 px, in x or in y, is a difference", () => {
    const f = NAMED.find((x) => x.name === "F5")!
    const s = SAVED[f.name] as Extract<Saved, { boxes: unknown }>
    for (const k of ["x", "y"] as const) {
      const moved = {
        ...s,
        boxes: s.boxes.map((b, i) => (i === 1 ? { ...b, [k]: b[k] + 1 } : b)),
      }
      expect(
        differences(moved, layoutDiagram(f, { test: AS_MAIN }))
      ).toHaveLength(1)
    }
  })
})

const lineLength = (a: Drawn["arrows"][number]) => {
  const [s, e] = lineOf(a)
  return Math.hypot(e.x - s.x, e.y - s.y)
}
const qualifies = (f: Fixture) =>
  overTwo(
    f.boxes.map((b) => b.id),
    f.arrows
  ).length > 0
type SavedDrawn = Extract<Saved, { boxes: unknown }>

/**
 * D146, after centring: in each column (left to right) or row (top to
 * bottom), each box is `main`'s plus 3 px for each D142 gap before it, less
 * half of the line's D142 gaps, since the line stands centred as before, plus
 * one amount for the whole diagram (where it starts); across the line, one
 * amount for the whole diagram. A D142 gap is one `main` drew 32 px wide in a
 * line with an arrow inside it. Left to right, x does not move; top to
 * bottom, the rows stay centred, so x moves only by the 3 px.
 */
export function movedOnlyByGaps(
  s: SavedDrawn,
  f: Fixture,
  d: Layout
): string[] {
  if (d.kind !== "drawn") return [`not drawn (${d.reason})`]
  const out: string[] = []
  if (d.direction !== s.direction) return [`direction ${d.direction}`]
  if (d.boxes.length !== s.boxes.length) return ["other boxes"]
  const lr = s.direction === "LR"
  const along = lr ? "y" : "x"
  const across = lr ? "x" : "y"
  const size = lr ? 40 : 0
  // The lines of `main`'s drawing: overlapping in x (a column) or at one y (a row).
  const lines: number[][] = []
  s.boxes.forEach((b, i) => {
    const line = lines.find((l) =>
      l.some((j) => {
        const o = s.boxes[j]
        return lr ? o.x < b.x + b.w && b.x < o.x + o.w : o.y === b.y
      })
    )
    if (line) line.push(i)
    else lines.push([i])
  })
  const shift = new Map<number, number>()
  for (const line of lines) {
    const ids = new Set(line.map((i) => s.boxes[i].id))
    const inside = f.arrows.some((a) => ids.has(a.from) && ids.has(a.to))
    // Units of the line in order, with a box and its small box as one.
    const units = [...ids]
      .map((id) => line.filter((i) => s.boxes[i].id === id))
      .map((is) => ({
        is,
        from: Math.min(...is.map((i) => s.boxes[i][along])),
        to: Math.max(
          ...is.map((i) => s.boxes[i][along] + (lr ? size : s.boxes[i].w))
        ),
      }))
      .sort((a, b) => a.from - b.from)
    let k = 0
    const ks = units.map((u, j) => {
      if (j > 0 && inside && u.from - units[j - 1].to === 32) k++
      return k
    })
    units.forEach((u, j) =>
      u.is.forEach((i) => shift.set(i, 3 * (ks[j] - k / 2)))
    )
  }
  const alongC = new Set<number>()
  const acrossC = new Set<number>()
  s.boxes.forEach((b, i) => {
    const n = d.boxes[i]
    if (n.id !== b.id || n.small !== b.small || n.w !== b.w)
      out.push(`${b.id} is another box`)
    alongC.add(n[along] - b[along] - shift.get(i)!)
    acrossC.add(n[across] - b[across])
  })
  if (alongC.size !== 1) out.push(`${along} moved by more than the gaps`)
  if (acrossC.size !== 1) out.push(`${across} moved unevenly`)
  if (lr ? [...acrossC][0] !== 0 : [...alongC][0] !== 0)
    out.push("a line moved sideways")
  return out
}

describe("D146: boxes move only by the space D142 adds", () => {
  const plain = ALL.filter(
    (f) => !f.boxes.some((b) => b.small) && !qualifies(f)
  )
  const withSmall = ALL.filter(
    (f) => f.boxes.some((b) => b.small) && !qualifies(f)
  )
  const MAIN_32 = { sameLayerGap: 32, headCounted: true }
  /**
   * The diagrams whose `main` drawing has a line under 20 px that does not
   * join two boxes of one column or row: D141 refuses that drawing and D142
   * does not lengthen it, so they are drawn another way (D143's stars, and two
   * boxes too wide to stand side by side, now one above the other).
   */
  const SHORT_ACROSS = [
    "chain of 2, words 16, English",
    "out of 2, words 16, English",
    "out of 4, words 16, English",
    "out of 6, words 16, English",
    "in of 2, words 16, English",
    "in of 4, words 16, English",
    "in of 6, words 16, English",
  ]

  it("finds the diagrams with no box over two and no small box, and those with small boxes", () => {
    expect(plain).toHaveLength(39)
    expect(withSmall.length).toBeGreaterThan(30)
    const short = plain.filter((f) => {
      const m = layoutDiagram(f, { test: AS_MAIN }) as Drawn
      return m.arrows.some((a) => {
        const [st, e] = lineOf(a)
        const within =
          m.direction === "LR"
            ? Math.abs(st.x - e.x) < 1e-9
            : Math.abs(st.y - e.y) < 1e-9
        return lineLength(a) < 20 && !within
      })
    })
    expect(short.map((f) => f.name).sort()).toEqual([...SHORT_ACROSS].sort())
  })

  it.each(plain.map((f) => [f.name, f] as const))(
    "%s: with the gap at 32, every box is main's to 0 px",
    (_, f) => {
      expect(
        differences(SAVED[f.name], layoutDiagram(f, { test: MAIN_32 }))
      ).toEqual([])
    }
  )

  it.each(
    plain
      .filter((f) => !SHORT_ACROSS.includes(f.name))
      .map((f) => [f.name, f] as const)
  )("%s: drawn as the app does, each box moved only by 3 px a gap", (_, f) => {
    expect(
      movedOnlyByGaps(SAVED[f.name] as SavedDrawn, f, layoutDiagram(f))
    ).toEqual([])
  })

  it("the diagrams with D142's gap in a column move, and the check sees a box moved by 1 px more", () => {
    const f = shapes().find((x) => x.name === "circle of 3, words 8, English")!
    const s = SAVED[f.name] as SavedDrawn
    const d = layoutDiagram(f) as Drawn
    expect(differences(s, d).length).toBeGreaterThan(0)
    expect(movedOnlyByGaps(s, f, d)).toEqual([])
    for (const k of ["x", "y"] as const) {
      const moved = {
        ...s,
        boxes: s.boxes.map((b, i) => (i === 1 ? { ...b, [k]: b[k] + 1 } : b)),
      }
      expect(movedOnlyByGaps(moved, f, d).length, k).toBeGreaterThan(0)
    }
  })

  /** Each box with its small box, as one: left edge, width and y. */
  const unitsOf = (bs: { id: string; x: number; y: number; w: number }[]) =>
    [...new Set(bs.map((b) => b.id))].map((id) => {
      const u = bs.filter((b) => b.id === id)
      const x0 = Math.min(...u.map((b) => b.x))
      return {
        id,
        x: x0,
        w: Math.max(...u.map((b) => b.x + b.w)) - x0,
        y: u[0].y,
      }
    })
  const sameUnits = (f: Fixture, test: TestOptions) => {
    const s = SAVED[f.name]
    const d = layoutDiagram(f, { test })
    if ("notDrawn" in s) return d.kind !== "drawn"
    return (
      d.kind === "drawn" &&
      d.direction === s.direction &&
      JSON.stringify(unitsOf(d.boxes)) === JSON.stringify(unitsOf(s.boxes))
    )
  }

  it.each(withSmall.map((f) => [f.name, f] as const))(
    "%s: with the gap at 32, each box and its small box keep main's left edge, width and y",
    (_, f) => {
      expect(sameUnits(f, MAIN_32)).toBe(true)
    }
  )

  it("a facing that also moves its box by 1 px fails it", () => {
    const nudged: TestOptions["facing"] = (p, arrows) => {
      const q = facing(p, arrows)
      const b = q.boxes.find((x) => !x.small && q.anchor.get(x.id) !== x)
      if (b) b.x += 1
      return q
    }
    const failed = withSmall.filter(
      (f) => !sameUnits(f, { ...MAIN_32, facing: nudged })
    )
    expect(failed.length).toBe(
      withSmall.filter((f) => !("notDrawn" in SAVED[f.name])).length
    )
  })
})

describe("D143: made-up diagrams lost and gained against main", () => {
  /**
   * The made-up diagrams main drew and this layout does not, and why D143 lets each go: main's drawing has a
   * line under 20 px without its head ("short", with main's shortest line), or a small box turned by D145 leaves
   * no layout, and with D145 removed the diagram is drawn again ("facing").
   */
  const LOST: Record<string, ["short", number] | ["facing"]> = {
    "made-up 701": ["facing"],
    "made-up 765": ["short", 17.4],
    "made-up 932": ["facing"],
  }
  const list = madeUp()
  const now = list.map((f) => ({ f, l: layoutDiagram(f) }))

  it("loses only the listed ones, each for the reason listed", () => {
    const lost = now.filter(
      ({ f, l }) => l.kind !== "drawn" && !MAIN_MADE_UP_NOT_DRAWN.has(f.name)
    )
    expect(lost.map(({ f }) => f.name)).toEqual(Object.keys(LOST))
    for (const { f } of lost) {
      const why = LOST[f.name]
      if (why[0] === "short") {
        const m = layoutDiagram(f, { test: AS_MAIN }) as Drawn
        const shortest = Math.min(...m.arrows.map(lineLength))
        expect(shortest).toBeCloseTo(why[1], 2)
        expect(shortest, f.name).toBeLessThan(20)
        // Not D145's loss: with D145 removed it is still not drawn.
        expect(
          layoutDiagram(f, { test: { facing: (p) => p } }).kind,
          f.name
        ).not.toBe("drawn")
      } else {
        expect(
          layoutDiagram(f, { test: { facing: (p) => p } }).kind,
          f.name
        ).toBe("drawn")
      }
    }
  })

  it("prints the made-up diagrams gained and lost, and the numbers of each kind", () => {
    const gained = now.filter(
      ({ f, l }) => l.kind === "drawn" && MAIN_MADE_UP_NOT_DRAWN.has(f.name)
    )
    const kinds: [string, (f: (typeof list)[0]) => boolean][] = [
      ["all", () => true],
      ["with words on arrows", (f) => f.withWords],
      ["with small boxes", (f) => f.withSmall],
      ["of 6 boxes", (f) => f.size === 6],
    ]
    const lines = kinds.map(([name, of]) => {
      const made = list.filter(of)
      const before = made.filter((f) => !MAIN_MADE_UP_NOT_DRAWN.has(f.name))
      const after = now.filter(({ f, l }) => of(f) && l.kind === "drawn")
      return `  ${name}: ${made.length} made, ${before.length} drawn on main, ${after.length} now`
    })
    process.stderr.write(
      [
        "made-up diagrams (T014, D143):",
        ...lines,
        `  gained: ${gained.map(({ f }) => f.name).join(", ")}`,
      ].join("\n") + "\n"
    )
    expect(gained.length).toBeGreaterThan(0)
  })
})
