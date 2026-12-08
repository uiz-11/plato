import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { DOT } from "./build-indicator"

const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8")

/** The custom properties set in one top-level block, such as `:root`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`)
  const body = css.slice(start, css.indexOf("\n}", start))
  return Object.fromEntries(
    [...body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2]])
  )
}

/** Relative luminance (WCAG 2.x) of a hex colour or a grey `oklch(L 0 0)`. */
function luminance(value: string): number {
  const grey = value.match(/^oklch\(([\d.]+) 0 0\)$/)
  // An achromatic OKLab colour has linear luminance L³.
  if (grey) return Number(grey[1]) ** 3
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (!hex) throw new Error(`unsupported colour ${value}`)
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex[1].slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("build light (#69)", () => {
  // The phone line sits on the page; the sidebar line on the sidebar, and on
  // its accent while hovered.
  it.each([":root", ".dark"])(
    "the building colour has 3:1 against every background it sits on (%s)",
    (selector) => {
      const t = tokens(selector)
      expect(t["--build"]).toBeDefined()
      for (const bg of ["--background", "--sidebar", "--sidebar-accent"]) {
        expect(contrast(t["--build"], t[bg])).toBeGreaterThanOrEqual(3)
      }
    }
  )

  it("tells queued, building and paused apart without colour", () => {
    // Drop every colour and keep the shape: fill, ring and outline.
    const shape = (classes: string) =>
      [
        ...new Set(
          classes
            .split(" ")
            .filter((c) => !c.includes(":"))
            .map((c) => c.match(/^(bg|ring|border)\b/)?.[1])
            .filter(Boolean)
        ),
      ]
        .sort()
        .join("+")
    const shapes = Object.values(DOT).map(shape)
    expect(new Set(shapes).size).toBe(3)
    expect(shape(DOT.building)).toBe("bg+ring")
    expect(shape(DOT.paused)).toBe("bg")
    expect(shape(DOT.queued)).toBe("border")
  })

  it("pulses only while building, and keeps the ring under reduced motion", () => {
    expect(DOT.building.split(" ")).toEqual(
      expect.arrayContaining([
        "animate-build-pulse",
        "motion-reduce:animate-none",
      ])
    )
    expect(DOT.building).not.toMatch(/motion-reduce:ring/)
    // Fading the whole dot would take it below 3:1 mid-pulse.
    expect(DOT.building).not.toContain("animate-pulse")
    expect(css).toMatch(
      /@keyframes build-pulse \{\s*50% \{\s*box-shadow: [^}]*\}\s*\}/
    )
    expect(
      css.match(/@keyframes build-pulse \{[^@]*?\n {2}\}/)?.[0]
    ).not.toMatch(/opacity/)
    expect(DOT.paused).not.toContain("animate")
    expect(DOT.queued).not.toContain("animate")
  })
})
