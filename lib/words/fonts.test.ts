import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

// v2.1 T003, D40 to D42: the face for Chinese marks and the font lists. The
// faces are read from `app/globals.css`, so a change to their number, weights
// or sources is made in one place and these checks follow it.
const ROOT = join(import.meta.dirname, "../..")
const css = readFileSync(join(ROOT, "app/globals.css"), "utf8")

const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)]
  .map((m) => m[1])
  .filter((b) => /font-family:\s*"Plato Chinese marks"/.test(b))

/** The code points a `unicode-range` value holds, as [from, to] pairs. */
function ranges(value: string): [number, number][] {
  return value.split(",").map((r) => {
    const [a, b] = r.trim().replace(/^U\+/i, "").split("-")
    return [parseInt(a, 16), parseInt(b ?? a, 16)]
  })
}
const inRange = (rs: [number, number][], ch: string) =>
  rs.some(([a, b]) => ch.codePointAt(0)! >= a && ch.codePointAt(0)! <= b)

describe("the face for Chinese marks (D40, D41)", () => {
  it("is in the stylesheet, from local fonts only", () => {
    expect(faces.length).toBeGreaterThan(0)
    for (const f of faces) {
      const src = /src:\s*([^;]*);/.exec(f)![1]
      expect(src).toMatch(/local\(/)
      expect(src).not.toMatch(/url\(/)
    }
  })

  it("covers the marks of the plan and leaves Geist's alone", () => {
    for (const f of faces) {
      const rs = ranges(/unicode-range:\s*([^;]*);/.exec(f)![1])
      for (const ch of [
        "…",
        "‘",
        "’",
        "“",
        "”",
        "（",
        "）",
        "，",
        "。",
        "　",
        "！",
        "：",
        "？",
      ])
        expect(inRange(rs, ch), ch).toBe(true)
      for (const ch of [
        "·",
        "—",
        "–",
        "A",
        "z",
        "5",
        "’".replace("’", "'"),
        "入",
      ])
        expect(inRange(rs, ch), ch).toBe(false)
    }
  })
})

describe("the font lists (D42)", () => {
  it("starts a Chinese list with the face, then Geist", () => {
    const m = /:lang\(zh-Hans\)\s*{\s*--font-sans:\s*([^;]*);/.exec(css)!
    const list = m[1].replace(/\s+/g, " ")
    expect(list).toMatch(
      /^"Plato Chinese marks", var\(--font-geist-sans\), "PingFang SC", "Microsoft YaHei", sans-serif$/
    )
  })
  it("keeps Geist alone for English", () => {
    const m = /:lang\(en\)\s*{\s*--font-sans:\s*([^;]*);/.exec(css)!
    expect(m[1].trim()).toBe("var(--font-geist-sans)")
  })
})

describe("weights", () => {
  it("writes no 700 anywhere in app/ or components/", () => {
    let out = ""
    try {
      out = execFileSync(
        "git",
        [
          "grep",
          "-nE",
          "font-bold|font-extrabold|font-black|font-\\[7|font-weight:\\s*[789]00|font-weight:\\s*bold",
          "--",
          "app",
          "components",
        ],
        { cwd: ROOT, encoding: "utf8" }
      )
    } catch {
      out = ""
    }
    expect(out).toBe("")
  })
  it("sets font-weight only to 400, 500 or 600", () => {
    const ws = [...css.matchAll(/font-weight:\s*(\w+)/g)].map((m) => m[1])
    for (const w of ws) expect(["400", "500", "600"]).toContain(w)
  })
})
