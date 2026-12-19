import { describe, expect, it } from "vitest"

import { NAMED, madeUp, shapes, type Fixture } from "./fixtures"
import { layoutDiagram, type Layout } from "./layout"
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

  it("are found again by the comparison, box for box, to 0 px", () => {
    for (const f of ALL)
      expect(differences(SAVED[f.name], layoutDiagram(f)), f.name).toEqual([])
  })

  it("name the made-up diagrams main did not draw, which are the ones it did not draw", () => {
    const not = madeUp().filter((f) => layoutDiagram(f).kind !== "drawn")
    expect(not.map((f) => f.name)).toEqual([...MAIN_MADE_UP_NOT_DRAWN])
    expect(not).toHaveLength(134)
  })

  it("a box moved by 1 px, in x or in y, is a difference", () => {
    const f = NAMED.find((x) => x.name === "F5")!
    const s = SAVED[f.name] as Extract<Saved, { boxes: unknown }>
    for (const k of ["x", "y"] as const) {
      const moved = {
        ...s,
        boxes: s.boxes.map((b, i) => (i === 1 ? { ...b, [k]: b[k] + 1 } : b)),
      }
      expect(differences(moved, layoutDiagram(f))).toHaveLength(1)
    }
  })
})
