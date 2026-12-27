import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { shape } from "@/lib/diagram/fixtures"

import { Diagram } from "./diagram"

// v2 T014, D146: the app never passes the test-only options, so the diagram
// on the page stands D142's 35 px apart.

describe("the diagram component (D142, D146)", () => {
  it("draws two boxes of one column joined by an arrow 35 px apart", () => {
    const f = shape("circle", 3, 8, 0, false)
    const html = renderToStaticMarkup(
      <Diagram boxes={f.boxes} arrows={f.arrows} description={f.description} />
    )
    const rects = [
      ...html.matchAll(
        /data-box="(\w+)"[^>]*>\s*<rect x="([\d.]+)" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/g
      ),
    ].map((m) => ({ id: m[1], x: +m[2], y: +m[3], h: +m[4] }))
    const b1 = rects.find((r) => r.id === "b1")!
    const b2 = rects.find((r) => r.id === "b2")!
    expect(b1.x).toBe(b2.x)
    expect(b2.y - (b1.y + b1.h)).toBe(35)
  })
})
