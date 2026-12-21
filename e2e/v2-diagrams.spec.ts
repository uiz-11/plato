import { expect, test, type Page } from "@playwright/test"

import {
  MADE_UP_SEED,
  NAMED,
  RULE_FIXTURES,
  SLOW,
  madeUp,
  shapes,
} from "../lib/diagram/fixtures"
import { GLYPH_PX } from "../lib/diagram/glyphs"
import { question, serveV2, text, tutor } from "./v2-harness"

// v2 T003: diagrams, measured on the drawn page (tasks, T003 Verify; D26 to
// D34). D32: this measures the page itself, by its own geometry, and does not
// call the layout's checks.

test.setTimeout(180_000)

interface Seen {
  name: string
  kind: "drawn" | "description" | "none"
  scale: number
  problems: string[]
}

/** Every rule of the plan, and D28's and D29's distances, checked on the drawn page. */
function measure(page: Page): Promise<Seen[]> {
  return page.evaluate(() => {
    type P = { x: number; y: number }
    type R = { x: number; y: number; w: number; h: number }
    const EPS = 0.05
    const rectOf = (r: DOMRect): R => ({
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
    })
    const textRect = (t: Element): R => {
      const range = document.createRange()
      range.selectNodeContents(t)
      return rectOf(range.getBoundingClientRect())
    }
    const meet = (a: R, b: R, gap = 0) =>
      a.x < b.x + b.w + gap - EPS &&
      b.x < a.x + a.w + gap - EPS &&
      a.y < b.y + b.h + gap - EPS &&
      b.y < a.y + a.h + gap - EPS
    const inside = (a: R, b: R) =>
      a.x >= b.x - EPS &&
      a.y >= b.y - EPS &&
      a.x + a.w <= b.x + b.w + EPS &&
      a.y + a.h <= b.y + b.h + EPS
    const dSeg = (p: P, a: P, b: P) => {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const l2 = dx * dx + dy * dy
      const t = l2
        ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
        : 0
      return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
    }
    const cr = (o: P, a: P, b: P) =>
      (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
    const cross = (a: P, b: P, c: P, d: P) =>
      cr(c, d, a) * cr(c, d, b) < 0 && cr(a, b, c) * cr(a, b, d) < 0
    const inTri = (p: P, t: P[]) => {
      const s = [cr(t[0], t[1], p), cr(t[1], t[2], p), cr(t[2], t[0], p)]
      return s.every((v) => v >= 0) || s.every((v) => v <= 0)
    }
    const inRect = (p: P, r: R) =>
      p.x > r.x + EPS &&
      p.x < r.x + r.w - EPS &&
      p.y > r.y + EPS &&
      p.y < r.y + r.h - EPS
    const corners = (r: R): P[] => [
      { x: r.x, y: r.y },
      { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.h },
      { x: r.x, y: r.y + r.h },
    ]
    const edges = (ps: P[]) =>
      ps.map((p, i) => [p, ps[(i + 1) % ps.length]] as const)
    /** Distance between two closed shapes given by their outlines (a segment is a shape of two points). */
    const dShapes = (a: P[], b: P[], aFilled: boolean, bFilled: boolean) => {
      if (
        aFilled &&
        b.some((p) =>
          a.length === 4
            ? inRect(p, {
                x: a[0].x,
                y: a[0].y,
                w: a[2].x - a[0].x,
                h: a[2].y - a[0].y,
              })
            : inTri(p, a)
        )
      )
        return 0
      if (
        bFilled &&
        a.some((p) =>
          b.length === 4
            ? inRect(p, {
                x: b[0].x,
                y: b[0].y,
                w: b[2].x - b[0].x,
                h: b[2].y - b[0].y,
              })
            : inTri(p, b)
        )
      )
        return 0
      const ea = a.length === 2 ? [[a[0], a[1]] as const] : edges(a)
      const eb = b.length === 2 ? [[b[0], b[1]] as const] : edges(b)
      let d = Infinity
      for (const [p, q] of ea)
        for (const [u, v] of eb) {
          if (cross(p, q, u, v)) return 0
          d = Math.min(
            d,
            dSeg(p, u, v),
            dSeg(q, u, v),
            dSeg(u, p, q),
            dSeg(v, p, q)
          )
        }
      return d
    }
    const nums = (d: string) =>
      (d.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number)

    const out: Seen[] = []
    for (const sec of document.querySelectorAll<HTMLElement>(
      "[data-fixture]"
    )) {
      const name = sec.dataset.fixture!
      const svg = sec.querySelector<SVGSVGElement>("svg[data-diagram=drawn]")
      if (!svg) {
        out.push({
          name,
          kind: sec.querySelector("[data-diagram=description]")
            ? "description"
            : "none",
          scale: 0,
          problems: [],
        })
        continue
      }
      const problems: string[] = []
      const S = rectOf(svg.getBoundingClientRect())
      const k = S.w / svg.viewBox.baseVal.width
      const ctm = svg.getScreenCTM()!
      const pt = (x: number, y: number): P => {
        const p = new DOMPoint(x, y).matrixTransform(ctm)
        return { x: p.x, y: p.y }
      }
      const boxes = [...svg.querySelectorAll("[data-box]")].map((g) => ({
        box: rectOf(g.querySelector("rect")!.getBoundingClientRect()),
        words: textRect(g.querySelector("text")!),
        label: g.getAttribute("data-box"),
      }))
      const arrows = [...svg.querySelectorAll("[data-arrow]")].map((g) => {
        const l = nums(g.querySelector("[data-part=line]")!.getAttribute("d")!)
        const h = nums(g.querySelector("[data-part=head]")!.getAttribute("d")!)
        const w = g.querySelector("[data-part=words]")
        return {
          label: g.getAttribute("data-arrow"),
          line: [pt(l[0], l[1]), pt(l[2], l[3])],
          head: [pt(h[0], h[1]), pt(h[2], h[3]), pt(h[4], h[5])],
          words: w ? textRect(w) : null,
        }
      })
      // Never cut, and never wider than the page or 340 px.
      const main = sec.getBoundingClientRect()
      if (
        S.w > 340 + EPS ||
        S.x < main.left - EPS ||
        S.x + S.w > main.right + EPS
      )
        problems.push("picture wider than its room")
      for (const b of boxes)
        if (!inside(b.box, S)) problems.push(`box ${b.label} cut`)
      for (const a of arrows)
        if (a.words && !inside(a.words, S))
          problems.push(`words of ${a.label} cut`)
      // No box overlaps another, and no word leaves its box.
      boxes.forEach((a, i) =>
        boxes.forEach((b, j) => {
          if (j > i && meet(a.box, b.box))
            problems.push(`boxes ${a.label} and ${b.label} overlap`)
        })
      )
      for (const b of boxes)
        if (!inside(b.words, b.box)) problems.push(`words leave box ${b.label}`)
      for (const a of arrows) {
        const tip = a.head[0]
        const start = a.line[0]
        // At least 20 px long before the page shrinks it.
        if (Math.hypot(tip.x - start.x, tip.y - start.y) / k < 20 - EPS)
          problems.push(`arrow ${a.label} under 20 px`)
        // D28: a head at most 10 px wide.
        if (
          Math.hypot(a.head[1].x - a.head[2].x, a.head[1].y - a.head[2].y) / k >
          10 + EPS
        )
          problems.push(`head of ${a.label} too wide`)
        // No arrow crosses a box.
        for (const b of boxes) {
          const r = corners(b.box)
          if (
            dShapes(a.line, r, false, true) === 0 ||
            dShapes(a.head, r, true, true) === 0
          )
            problems.push(`arrow ${a.label} crosses box ${b.label}`)
        }
      }
      // D28: no arrow lies on another: at most 12 px of it within 4 px, the head included.
      arrows.forEach((a, i) =>
        arrows.forEach((b, j) => {
          if (i === j) return
          const s = a.line[0]
          const t = a.head[0]
          const len = Math.hypot(t.x - s.x, t.y - s.y)
          // The middles of pieces 0.05 px long.
          const steps = Math.ceil(len / (0.05 * k))
          let near = 0
          for (let n = 0; n < steps; n++) {
            const p = {
              x: s.x + ((t.x - s.x) * (n + 0.5)) / steps,
              y: s.y + ((t.y - s.y) * (n + 0.5)) / steps,
            }
            if (
              dSeg(p, b.line[0], b.head[0]) <= 4 * k + EPS ||
              dShapes([p, p], b.head, false, true) <= 4 * k + EPS
            )
              near++
          }
          if ((near * len) / steps / k > 12 + EPS)
            problems.push(`arrow ${a.label} lies on ${b.label}`)
        })
      )
      // D29: the words on an arrow keep 3 px from every line and head, and touch no box or other words.
      const words = arrows.flatMap((a) =>
        a.words ? [{ r: a.words, label: a.label }] : []
      )
      for (const w of words) {
        const r = corners(w.r)
        for (const a of arrows)
          if (
            dShapes(a.line, r, false, true) < 3 * k - EPS ||
            dShapes(a.head, r, true, true) < 3 * k - EPS
          )
            problems.push(`words of ${w.label} within 3 px of ${a.label}`)
        for (const b of boxes)
          if (meet(w.r, b.box))
            problems.push(`words of ${w.label} touch box ${b.label}`)
        for (const o of words)
          if (o !== w && meet(w.r, o.r))
            problems.push(`words of ${w.label} touch words of ${o.label}`)
      }
      out.push({ name, kind: "drawn", scale: k, problems })
    }
    return out
  })
}

async function open(page: Page, set: string, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(`/test/diagrams?set=${set}`)
  await page.locator("[data-fixture]").first().waitFor()
  await page.evaluate(() => document.fonts.ready)
}

for (const width of [390, 320]) {
  test(`the task's diagrams are drawn and pass every check at ${width} px`, async ({
    page,
  }) => {
    await open(page, "named", width)
    const seen = await measure(page)
    for (const f of NAMED)
      expect(
        seen.find((s) => s.name === f.name),
        f.name
      ).toMatchObject({ kind: "drawn", problems: [] })
    expect(seen.find((s) => s.name === "Looks")).toMatchObject({
      kind: "drawn",
      problems: [],
    })
    // A page narrower than 340 px and its padding shrinks the picture to fit.
    const scale = seen.find((s) => s.name === "F5")!.scale
    expect(scale).toBeCloseTo(Math.min(1, (width - 32) / 340), 2)
  })

  test(`every chain, star and circle is drawn and passes every check at ${width} px`, async ({
    page,
  }) => {
    await open(page, "shapes", width)
    const seen = await measure(page)
    expect(seen.map((s) => s.name)).toEqual(shapes().map((f) => f.name))
    for (const s of seen)
      expect(s, s.name).toMatchObject({ kind: "drawn", problems: [] })
  })

  test(`each of the 1,000 made-up diagrams is drawn and passes every check, or shows its description, at ${width} px`, async ({
    page,
  }) => {
    await open(page, "made", width)
    const seen = await measure(page)
    const list = madeUp(MADE_UP_SEED)
    expect(seen.map((s) => s.name)).toEqual(list.map((f) => f.name))
    for (const s of seen) {
      expect(s.kind, s.name).not.toBe("none")
      expect(s.problems, s.name).toEqual([])
    }
    const drawn = new Set(
      seen.filter((s) => s.kind === "drawn").map((s) => s.name)
    )
    const kinds = [
      ["with words on arrows", list.filter((f) => f.withWords), 280],
      ["with small boxes", list.filter((f) => f.withSmall), 320],
      ["of 6 boxes", list.filter((f) => f.size === 6), 100],
    ] as const
    const lines = [
      `drawn on the page at ${width} px: ${drawn.size} of 1000 (${(drawn.size / 10).toFixed(1)} %)`,
    ]
    for (const [name, of, floor] of kinds) {
      const n = of.filter((f) => drawn.has(f.name)).length
      lines.push(`  ${name}: ${of.length} made, ${n} drawn`)
      expect(n, name).toBeGreaterThanOrEqual(floor)
    }
    console.log(lines.join("\n"))
    expect(drawn.size).toBeGreaterThanOrEqual(800)
  })
}

// v2 T014: lines without their heads (D141), one box over two (D144) and a
// small box that faces its arrows (D145), measured on the drawn page.
for (const width of [390, 320]) {
  test(`T014's diagrams are drawn and pass every check at ${width} px`, async ({
    page,
  }) => {
    await open(page, "rules", width)
    const seen = await measure(page)
    expect(seen.map((s) => s.name)).toEqual(RULE_FIXTURES.map((f) => f.name))
    for (const s of seen)
      expect(s, s.name).toMatchObject({ kind: "drawn", problems: [] })
  })

  test(`every arrow's line, its head not counted, is 20 px or more at ${width} px`, async ({
    page,
  }) => {
    for (const set of ["named", "shapes", "rules"]) {
      await open(page, set, width)
      const short = await page.evaluate(() => {
        const out: string[] = []
        for (const svg of document.querySelectorAll<SVGSVGElement>(
          "svg[data-diagram=drawn]"
        )) {
          const k =
            svg.getBoundingClientRect().width / svg.viewBox.baseVal.width
          const ctm = svg.getScreenCTM()!
          for (const g of svg.querySelectorAll("[data-arrow]")) {
            const n = (
              g
                .querySelector("[data-part=line]")!
                .getAttribute("d")!
                .match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []
            ).map(Number)
            const a = new DOMPoint(n[0], n[1]).matrixTransform(ctm)
            const b = new DOMPoint(n[2], n[3]).matrixTransform(ctm)
            const l = Math.hypot(b.x - a.x, b.y - a.y) / k
            if (l < 20 - 0.05)
              out.push(
                `${svg.closest("[data-fixture]")!.getAttribute("data-fixture")} ${g.getAttribute("data-arrow")}: ${l.toFixed(2)}`
              )
          }
        }
        return out
      })
      expect(short, set).toEqual([])
    }
  })

  test(`F15 is drawn as the wireframes draw it at ${width} px`, async ({
    page,
  }) => {
    await open(page, "named", width)
    const f15 = page.locator("[data-fixture=F15]")
    const svg = f15.locator("svg")
    const k = await svg.evaluate(
      (s: SVGSVGElement) =>
        s.getBoundingClientRect().width / s.viewBox.baseVal.width
    )
    const rect = async (sel: string) => {
      const r = (await f15.locator(`${sel} rect`).boundingBox())!
      return { x: r.x / k, y: r.y / k, w: r.width / k, h: r.height / k }
    }
    const i = await rect("[data-box=i]:not([data-small])")
    const o = await rect("[data-box=o]:not([data-small])")
    const m = await rect("[data-box=m]:not([data-small])")
    const po = await rect("[data-box=o][data-small]")
    const pm = await rect("[data-box=m][data-small]")
    // istiod above, Orders and Maps in one row below it, Orders on the left.
    expect(i.y + i.h).toBeLessThan(o.y)
    expect(Math.abs(o.y - m.y)).toBeLessThan(0.5)
    expect(o.x + o.w).toBeLessThan(m.x)
    // Orders' proxy on its right, Maps' on its left, at one height.
    expect(po.x).toBeGreaterThan(o.x + o.w)
    expect(pm.x + pm.w).toBeLessThan(m.x)
    expect(Math.abs(po.y + po.h / 2 - (pm.y + pm.h / 2))).toBeLessThanOrEqual(
      0.5
    )
    // The arrow between them, 20 px or more without its head.
    const line = await f15
      .locator("[data-arrow='o>m'] [data-part=line]")
      .evaluate((p: SVGPathElement) => {
        const n = (
          p.getAttribute("d")!.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []
        ).map(Number)
        const ctm = p.ownerSVGElement!.getScreenCTM()!
        const a = new DOMPoint(n[0], n[1]).matrixTransform(ctm)
        const b = new DOMPoint(n[2], n[3]).matrixTransform(ctm)
        return Math.hypot(b.x - a.x, b.y - a.y)
      })
    expect(line / k).toBeGreaterThanOrEqual(20)
  })
}

test("a diagram that cannot be drawn shows its description as text, with nothing added", async ({
  page,
}) => {
  await open(page, "named", 390)
  const slow = page.locator("[data-fixture=slow]")
  await expect(slow.locator("[data-diagram=description]")).toHaveText(
    "A diagram that takes many tries."
  )
  await expect(slow.locator("svg")).toHaveCount(0)
  await expect(slow.getByRole("img")).toHaveCount(0)
})

const LIGHT = {
  blue: "rgb(47, 111, 222)",
  blueGround: "rgba(47, 111, 222, 0.25)",
  grey: "rgb(221, 221, 221)",
}
const DARK = {
  blue: "rgb(110, 160, 255)",
  blueGround: "rgba(110, 160, 255, 0.25)",
  grey: "rgb(64, 64, 64)",
}

for (const [scheme, c] of [
  ["light", LIGHT],
  ["dark", DARK],
] as const) {
  test(`blue, grey and white boxes, large and small, have the wireframes' colours in ${scheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await open(page, "named", 390)
    await expect(page.locator("html")).toHaveClass(
      scheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/
    )
    // Colours as drawn, in rgb, resolved by the browser from what the page paints.
    const looks = await page.evaluate(() => {
      const sec = document.querySelector("[data-fixture=Looks]")!
      const canvas = document.createElement("canvas").getContext("2d")!
      // The canvas writes an sRGB colour as #rrggbb or rgba(); anything else (oklch) is opaque here and read back
      // from a painted pixel.
      const rgb = (c: string) => {
        canvas.fillStyle = "#000"
        canvas.fillStyle = c
        const f = String(canvas.fillStyle)
        if (f.startsWith("rgba")) return f
        if (f.startsWith("#"))
          return `rgb(${parseInt(f.slice(1, 3), 16)}, ${parseInt(f.slice(3, 5), 16)}, ${parseInt(f.slice(5, 7), 16)})`
        canvas.clearRect(0, 0, 1, 1)
        canvas.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
        if (a !== 255) throw new Error(`not opaque: ${c}`)
        return `rgb(${r}, ${g}, ${b})`
      }
      const svg = sec.querySelector("svg")!
      const text = rgb(getComputedStyle(svg).color)
      const ground = rgb(getComputedStyle(document.body).backgroundColor)
      return {
        text,
        ground,
        boxes: [...sec.querySelectorAll("[data-box]")].map((g) => {
          const r = getComputedStyle(g.querySelector("rect")!)
          return {
            id: g.getAttribute("data-box"),
            small: g.hasAttribute("data-small"),
            fill: rgb(r.fill),
            stroke: rgb(r.stroke),
            width: r.strokeWidth,
            words: rgb(getComputedStyle(g.querySelector("text")!).fill),
          }
        }),
      }
    })
    const blue = { fill: c.blueGround, stroke: c.blue }
    const grey = { fill: c.grey, stroke: looks.text }
    const white = { fill: looks.ground, stroke: looks.text }
    expect(looks.boxes).toEqual([
      { id: "a", small: false, ...blue, width: "1.5px", words: looks.text },
      { id: "a", small: true, ...white, width: "1.5px", words: looks.text },
      { id: "b", small: false, ...grey, width: "1.5px", words: looks.text },
      { id: "b", small: true, ...blue, width: "1.5px", words: looks.text },
      { id: "c", small: false, ...white, width: "1.5px", words: looks.text },
      { id: "c", small: true, ...grey, width: "1.5px", words: looks.text },
    ])
    expect(looks.ground).toBe(
      scheme === "dark" ? "rgb(10, 10, 10)" : "rgb(255, 255, 255)"
    )
  })
}

test("F15 has istiod blue, the two proxies grey, and Orders and Maps white", async ({
  page,
}) => {
  await open(page, "named", 390)
  const f15 = page.locator("[data-fixture=F15]")
  const look = (sel: string) => f15.locator(sel).getAttribute("data-look")
  const fill = (sel: string) =>
    f15.locator(`${sel} rect`).evaluate((r) => getComputedStyle(r).fill)
  expect(await look("[data-box=i]:not([data-small])")).toBe("focus")
  for (const id of ["o", "m"]) {
    expect(await look(`[data-box=${id}][data-small]`)).toBe("quiet")
    expect(await fill(`[data-box=${id}][data-small]`)).toBe(
      "rgb(221, 221, 221)"
    )
    expect(await look(`[data-box=${id}]:not([data-small])`)).toBe("plain")
  }
  expect(await fill("[data-box=i]:not([data-small])")).toBe(
    "rgba(47, 111, 222, 0.25)"
  )
  await expect(f15.locator("[data-arrow='i>o'] [data-part=words]")).toHaveText(
    "rules"
  )
})

test("a screen reader gets one picture, named by the description and the words of each blue box (D33)", async ({
  page,
}) => {
  await open(page, "named", 390)
  const name = (fixture: string) =>
    page.locator(`[data-fixture="${fixture}"]`).getByRole("img")
  await expect(name("F15")).toHaveAccessibleName(
    "istiod sends the rules to the proxies of Orders and Maps. In blue: istiod."
  )
  await expect(name("F10")).toHaveAccessibleName(
    "Every program now has a proxy, and the messages go from proxy to proxy. In blue: proxy at Orders, proxy at Riders, proxy at Tracking, proxy at Maps."
  )
  await expect(name("F5")).toHaveAccessibleName(
    "Orders, Riders and Tracking each send messages to Maps."
  )
  // The words inside are not read one by one: one picture, and no box's words of their own.
  const f15 = page.locator("[data-fixture=F15]")
  await expect(f15.getByRole("img")).toHaveCount(1)
  const tree = await f15.ariaSnapshot()
  expect(tree, tree).toContain("istiod sends the rules")
  expect(tree, tree).not.toMatch(/text: (Orders|Maps|proxy|rules)/)
  expect(tree.replace(/"[^"]*"/g, ""), tree).not.toMatch(
    /Orders|Maps|proxy|rules/
  )
})

test("D26: no number of the table is under what Chromium draws", async ({
  page,
}) => {
  await open(page, "named", 390)
  const px = (await page.evaluate(`(async () => {
    await document.fonts.ready
    const svg = document.querySelector("svg[data-diagram]")
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text")
    svg.append(text)
    const width = function (s) { text.textContent = s; return text.getComputedTextLength() }
    const out = []
    for (let c = 0x20; c <= 0x7e; c++) out.push(width("n" + String.fromCharCode(c) + "n") - width("nn"))
    text.remove()
    return out
  })()`)) as number[]
  expect(px).toHaveLength(95)
  // Fractional widths at any scale, also where Chromium rounds them (Linux).
  expect(
    await page
      .locator("svg[data-diagram]")
      .first()
      .evaluate((svg) => getComputedStyle(svg).textRendering)
  ).toBe("geometricprecision")
  // The page's Geist is loaded, or every width would be the fallback's.
  expect(
    await page.evaluate(
      () =>
        document.fonts.check("14px Geist") ||
        [...document.fonts].some(
          (f) => /Geist/.test(f.family) && f.status === "loaded"
        )
    )
  ).toBe(true)
  px.forEach((w, i) =>
    expect(
      GLYPH_PX[i],
      `${String.fromCharCode(32 + i)} drawn ${w}`
    ).toBeGreaterThanOrEqual(w - 0.001)
  )
})

// The lesson's own page draws a diagram the tutor sends (T002 and T003, whichever merged last).
const s = serveV2(9)
test("a diagram the tutor sends in a lesson is drawn on the lesson's page @phone", async ({
  page,
}) => {
  const f15 = NAMED.find((f) => f.name === "F15")!
  await s.start()
  await s.connect(page)
  expect((await s.seed(s.lessonSeed())).status).toBe(200)
  s.fake().respondWith(
    tutor({
      pieces: [
        text("istiod sends the rules."),
        {
          type: "diagram",
          boxes: f15.boxes,
          arrows: f15.arrows,
          description: f15.description,
        },
        question("Clear?"),
      ],
      holdMs: 100,
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("go on")
  await page.getByRole("button", { name: "Send" }).click()
  const diagram = page.locator("[data-entry=diagram]")
  await expect(diagram.getByRole("img")).toHaveAccessibleName(
    "istiod sends the rules to the proxies of Orders and Maps. In blue: istiod."
  )
  await expect(diagram.locator("[data-box]")).toHaveCount(5)
  await expect(diagram.locator("[data-arrow]")).toHaveCount(3)
  await expect(
    diagram.locator("[data-arrow='i>o'] [data-part=words]")
  ).toHaveText("rules")
})

test("typing in the box does not lay out the lesson's diagrams again", async ({
  page,
}) => {
  // SLOW uses all of D30's 20,000 tries, about 150 ms in Chromium on this Mac,
  // and then shows its description. Laid out again on each key, ten keys took
  // about 1,500 ms; laid out once, 9 to 25 ms over five runs.
  await s.start()
  await s.connect(page)
  expect((await s.seed(s.lessonSeed())).status).toBe(200)
  s.fake().respondWith(
    tutor({
      pieces: [
        {
          type: "diagram",
          boxes: SLOW.boxes,
          arrows: SLOW.arrows,
          description: SLOW.description,
        },
        question("Clear?"),
      ],
      holdMs: 100,
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("go on")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(
    page.locator("[data-entry=diagram] [data-diagram=description]")
  ).toHaveText(SLOW.description)
  await expect(box).toBeEditable()
  await box.focus()
  // Timed in the page: from the first key down to the tenth key's text in the box.
  await page.evaluate(
    "window.__keys = []; document.addEventListener('keydown', () => window.__keys.push(performance.now()), true)"
  )
  await box.pressSequentially("0123456789")
  await expect(box).toHaveValue("0123456789")
  const ms = await page.evaluate(
    "new Promise((r) => requestAnimationFrame(() => r(performance.now() - window.__keys[0])))"
  )
  expect(ms as number).toBeLessThan(500)
})

// D159: a diagram whose words are too wide shows its description as the
// lesson's text: its size and leading, and [f1] as a source number that opens
// f1's source. A drawn diagram on the same page stays a picture.
test("a diagram with words too wide shows its description as the lesson's text, with its source number @phone", async ({
  page,
}) => {
  const f15 = NAMED.find((f) => f.name === "F15")!
  const material = "A proxy passes traffic between programs."
  await s.start()
  await s.connect(page)
  expect(
    (
      await s.seed(
        s.lessonSeed({
          material,
          entries: [
            {
              who: "tutor",
              kind: "text",
              text: "Envoy is the proxy beside each program [f1].",
            },
            {
              who: "tutor",
              kind: "diagram",
              body: {
                // 17 wide: one over a box's 16.
                boxes: [
                  { id: "a", words: "n".repeat(17) },
                  { id: "b", words: "Maps" },
                ],
                arrows: [{ from: "a", to: "b" }],
                description: "Orders asks Maps through two proxies [f1].",
              },
            },
            {
              who: "tutor",
              kind: "diagram",
              body: {
                boxes: f15.boxes,
                arrows: f15.arrows,
                description: f15.description,
              },
            },
            { who: "tutor", kind: "question", text: "Clear?" },
          ],
        })
      )
    ).status
  ).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const fallback = page.locator(
    "[data-entry=diagram] [data-diagram=description]"
  )
  await expect(fallback).toHaveCount(1)
  await expect(fallback).toHaveAttribute("data-reason", "words-too-wide")
  await expect(fallback).toContainText("Orders asks Maps through two proxies")
  await expect(fallback).not.toContainText("[f1]")
  // The positive control: the other diagram is still drawn.
  await expect(
    page.locator("[data-entry=diagram]").getByRole("img")
  ).toHaveCount(1)

  // The description's paragraph has the size and leading of the text entry's.
  const look = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((p) => {
        const c = getComputedStyle(p)
        return { size: c.fontSize, leading: c.lineHeight }
      })
  const textLook = await look("[data-entry=text] p")
  expect(textLook.size).toBe("14px")
  expect(
    await look("[data-entry=diagram] [data-diagram=description] p")
  ).toEqual(textLook)

  // [f1] is a source number that opens f1's source.
  const mark = fallback.getByRole("button", { name: "Source 1" })
  await expect(mark).toBeVisible()
  await mark.click()
  const panel = page.getByRole("dialog")
  await expect(panel).toBeVisible()
  await expect(panel).toContainText("Source of l1")
  await expect(panel).toContainText(`Quote of ${material}`)
  await page.keyboard.press("Escape")
  await expect(panel).toBeHidden()
  await expect(mark).toBeFocused()
})
