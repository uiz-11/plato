import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { LIST } from "@/lib/words"
import { rowsOfB } from "@/test/wireframes-b"

// v2.1 T004 (D52, D58): the phone app's own words, in ios/Plato/Words.swift,
// are B10's lines, both ways and in order, and each is a line of the list.

const SWIFT = join(process.cwd(), "ios/Plato/Words.swift")

/** A Swift string literal, escapes included. */
const LITERAL = String.raw`"((?:[^"\\\n]|\\.)*)"`
const PAIR = new RegExp(
  String.raw`Line\(\s*en:\s*${LITERAL},\s*zh:\s*${LITERAL}\s*\)`,
  "g"
)

function unescape(s: string): string {
  return s.replace(
    /\\(u\{([0-9a-fA-F]+)\}|.)/g,
    (_, e: string, hex?: string) =>
      hex
        ? String.fromCodePoint(parseInt(hex, 16))
        : ({ n: "\n", t: "\t", r: "\r", "0": "\0" }[e] ?? e)
  )
}

/** Each `Line(en:, zh:)` of the Swift file, in order. */
function pairsOf(swift: string): { en: string; zh: string }[] {
  return [...swift.matchAll(PAIR)].map((m) => ({
    en: unescape(m[1]),
    zh: unescape(m[2]),
  }))
}

describe("the phone app's words", () => {
  const swift = readFileSync(SWIFT, "utf8")
  const pairs = pairsOf(swift)
  const b10 = rowsOfB()
    .filter((r) => r.section === "B10")
    .map(({ en, zh }) => ({ en, zh }))

  it("are six lines, each read whole", () => {
    expect(pairs).toHaveLength(6)
    expect(swift.match(/Line\(/g)).toHaveLength(6)
  })

  it("are B10's lines, both ways and in order", () => {
    expect(b10).toHaveLength(6)
    expect(pairs).toEqual(b10)
  })

  it("are each a line of the list", () => {
    const lines = new Set(
      Object.values(LIST)
        .filter((e) => typeof e.en === "string")
        .map((e) => `${e.en}\n${e.zh}`)
    )
    for (const p of pairs) expect(lines).toContain(`${p.en}\n${p.zh}`)
  })

  it("reads escapes, so a quote or ’ cannot make it read fewer", () => {
    const read = pairsOf(
      String.raw`Line(en: "Say \"hi\"", zh: "说\u{201C}嗨\u{201D}") Line(en: "Can’t", zh: "不")`
    )
    expect(read).toEqual([
      { en: 'Say "hi"', zh: "说“嗨”" },
      { en: "Can’t", zh: "不" },
    ])
  })
})

// v3 T007 (D104): the reason iOS shows when the app first asks for the camera.
describe("the camera's reason", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")
  const key = "NSCameraUsageDescription"
  const file = JSON.parse(read("ios/Plato/InfoPlist.xcstrings"))
  const { en, "zh-Hans": zh } = file.strings[key].localizations

  it("is the wireframes' line, both ways", () => {
    const row = `<td>${en.stringUnit.value}</td><td>${zh.stringUnit.value}</td>`
    expect(row).toMatch(/camera.*拍摄/)
    expect(read("test/fixtures/wireframes/v3.html")).toContain(row)
  })

  it("is the same in the Debug and the Release app", () => {
    for (const plist of ["Info.plist", "Info-Debug.plist"]) {
      expect(read(`ios/Config/${plist}`)).toContain(
        `<key>${key}</key>\n\t<string>${en.stringUnit.value}</string>`
      )
    }
  })
})
