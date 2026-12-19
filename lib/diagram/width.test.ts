import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { countChars } from "@/lib/tutor/pieces"

import { GLYPH_PX } from "./glyphs"
import { characters, pxOf, widthOf } from "./width"

describe("widthOf (D25)", () => {
  it("counts a Chinese, Japanese or Korean character as 2 and a Latin letter, digit, space or mark as 1", () => {
    expect(widthOf("订单程序")).toBe(8)
    expect(widthOf("あア한")).toBe(6)
    expect(widthOf("Orders 2, ok.")).toBe(13)
    expect(widthOf("点餐程序订单记录")).toBe(16)
    expect(widthOf("Boss, at lunch")).toBe(14)
  })

  it("counts a full-width mark as 2", () => {
    expect(widthOf("，。、（）")).toBe(10)
    expect(widthOf("\u3000")).toBe(2)
  })

  it("counts 𠮷, which is two UTF-16 units, as one Chinese character", () => {
    expect("𠮷".length).toBe(2)
    expect(widthOf("𠮷")).toBe(2)
  })

  it.each(["🤷‍♀️", "👨‍👩‍👧", "🇨🇳", "1️⃣", "👍🏽"])(
    "counts the emoji %s as 2, whatever it is made of",
    (e) => {
      expect(characters(e)).toHaveLength(1)
      expect(widthOf(e)).toBe(2)
    }
  )

  it("counts a letter with an accent as 1, written as one code point or as two", () => {
    expect(widthOf("é")).toBe(1)
    expect(widthOf("e\u0301")).toBe(1)
  })

  it("is not the count Settings uses, which goes by code point (D5)", () => {
    expect(countChars("👨‍👩‍👧")).toBe(5)
    expect(widthOf("👨‍👩‍👧")).toBe(2)
  })
})

describe("pxOf (D26)", () => {
  it("takes a printable ASCII character's px from the table", () => {
    expect(GLYPH_PX).toHaveLength(95)
    expect(pxOf("i")).toBe(GLYPH_PX["i".charCodeAt(0) - 32])
    expect(pxOf("W")).toBe(GLYPH_PX["W".charCodeAt(0) - 32])
    expect(pxOf(" ")).toBe(GLYPH_PX[0])
    expect(pxOf("W")).toBeGreaterThan(3 * pxOf("i"))
  })

  it("counts a letter with an accent as its letter", () => {
    expect(pxOf("é")).toBe(pxOf("e"))
    expect(pxOf("e\u0301")).toBe(pxOf("e"))
    expect(pxOf("Ö")).toBe(pxOf("O"))
  })

  it("gives 14 to a Chinese, Japanese or Korean character or a full-width mark, and 19 to anything else", () => {
    // D26's numbers, written out so a change to the constants turns this red.
    expect(pxOf("订单")).toBe(28)
    expect(pxOf("𠮷")).toBe(14)
    expect(pxOf("，")).toBe(14)
    expect(pxOf("👨‍👩‍👧")).toBe(19)
    expect(pxOf("→")).toBe(19)
    expect(pxOf("Ж")).toBe(19)
  })

  it("has no number under WebKit's, from the file the script writes beside the table", () => {
    const webkit = JSON.parse(
      readFileSync(join(import.meta.dirname, "glyphs-webkit.json"), "utf8")
    ) as {
      px: number[]
    }
    expect(webkit.px).toHaveLength(95)
    GLYPH_PX.forEach((px, i) =>
      expect(px, String.fromCharCode(32 + i)).toBeGreaterThanOrEqual(
        webkit.px[i]
      )
    )
  })

  it("has no number under Linux Chromium's, which CI draws with, from the file the script writes with --linux", () => {
    const linux = JSON.parse(
      readFileSync(join(import.meta.dirname, "glyphs-linux.json"), "utf8")
    ) as {
      px: number[]
    }
    expect(linux.px).toHaveLength(95)
    GLYPH_PX.forEach((px, i) =>
      expect(px, String.fromCharCode(32 + i)).toBeGreaterThanOrEqual(
        linux.px[i]
      )
    )
  })
})
