import { describe, expect, it } from "vitest"

import { checkPiece, countChars, PieceScanner, widthOf } from "./pieces"

const none = new Set<string>()
const ok = (r: ReturnType<typeof checkPiece>) => r.ok

describe("countChars", () => {
  it("counts code points and a line break as one", () => {
    expect(countChars("懂𠮷")).toBe(2)
    expect(countChars("a\r\nb")).toBe(3)
    expect(countChars("a\rb\nc")).toBe(5)
  })
})

describe("checkPiece text and question", () => {
  it("accepts 4,000 characters and refuses 4,001", () => {
    expect(ok(checkPiece({ type: "text", text: "a".repeat(4000) }, none))).toBe(
      true
    )
    expect(ok(checkPiece({ type: "text", text: "a".repeat(4001) }, none))).toBe(
      false
    )
  })
  it("counts 𠮷 as one", () => {
    expect(
      ok(checkPiece({ type: "question", text: "𠮷".repeat(4000) }, none))
    ).toBe(true)
    expect(
      ok(checkPiece({ type: "question", text: "𠮷".repeat(4001) }, none))
    ).toBe(false)
  })
  it("refuses words that are only white space, also U+3000 and U+00A0", () => {
    for (const text of ["", "  \n", "　　", " "])
      expect(ok(checkPiece({ type: "text", text }, none))).toBe(false)
  })
  it("refuses a point of another subject and keeps a known one", () => {
    expect(
      ok(checkPiece({ type: "text", text: "x", point: "p9" }, new Set(["p1"])))
    ).toBe(false)
    expect(
      checkPiece({ type: "text", text: "x", point: "p1" }, new Set(["p1"]))
    ).toEqual({
      ok: true,
      piece: { type: "text", text: "x", point: "p1" },
    })
  })
  it("drops fields it does not know and refuses other types", () => {
    expect(checkPiece({ type: "text", text: "x", html: "<b>" }, none)).toEqual({
      ok: true,
      piece: { type: "text", text: "x" },
    })
    expect(ok(checkPiece({ type: "html", text: "x" }, none))).toBe(false)
    expect(ok(checkPiece("x", none))).toBe(false)
  })
})

describe("checkPiece diagram and outline", () => {
  const box = (id: string, words = "a") => ({ id, words })
  const diagram = (extra: object) => ({
    type: "diagram",
    boxes: [box("a"), box("b")],
    arrows: [{ from: "a", to: "b" }],
    description: "a to b",
    ...extra,
  })
  it("takes a diagram of 1 to 6 boxes with arrows between them", () => {
    expect(ok(checkPiece(diagram({}), none))).toBe(true)
    expect(ok(checkPiece(diagram({ boxes: [] }), none))).toBe(false)
    expect(
      ok(
        checkPiece(
          diagram({ boxes: "abcdefg".split("").map((c) => box(c)) }),
          none
        )
      )
    ).toBe(false)
    expect(ok(checkPiece(diagram({ boxes: [box("a"), box("a")] }), none))).toBe(
      false
    )
    expect(
      ok(checkPiece(diagram({ arrows: [{ from: "a", to: "z" }] }), none))
    ).toBe(false)
  })
  it("measures widths, but saves words that are too wide as they are (D5)", () => {
    expect(widthOf("中文abc")).toBe(7)
    expect(
      ok(
        checkPiece(
          diagram({ boxes: [box("a", "中".repeat(9)), box("b")] }),
          none
        )
      )
    ).toBe(true)
    expect(
      ok(
        checkPiece(
          diagram({
            boxes: [
              { id: "a", words: "x", small: { words: "123456789" } },
              box("b"),
            ],
          }),
          none
        )
      )
    ).toBe(true)
  })
  it("refuses a diagram with no description or a box with blank words", () => {
    expect(ok(checkPiece(diagram({ description: " \u3000" }), none))).toBe(
      false
    )
    expect(
      ok(checkPiece(diagram({ boxes: [box("a", " "), box("b")] }), none))
    ).toBe(false)
  })
  it("takes an outline of 1 to 40 points", () => {
    const outline = (points: string[]) => ({
      type: "outline",
      points,
      left_out: "",
      minutes: 15,
    })
    expect(ok(checkPiece(outline(["a"]), none))).toBe(true)
    expect(ok(checkPiece(outline([]), none))).toBe(false)
    expect(ok(checkPiece(outline(Array(41).fill("a")), none))).toBe(false)
    expect(ok(checkPiece(outline(["a".repeat(301)]), none))).toBe(false)
  })
})

describe("PieceScanner", () => {
  const args = JSON.stringify({
    pieces: [
      { type: "text", text: 'say "}" and ] \\ ok' },
      { type: "question", text: "Why?" },
    ],
    taught: ["p1"],
    close: false,
  })
  it("returns a piece the moment its bracket arrives, whatever the chunking", () => {
    for (const size of [1, 3, 7, args.length]) {
      const s = new PieceScanner()
      const got: unknown[][] = []
      for (let i = 0; i < args.length; i += size)
        got.push(s.push(args.slice(i, i + size)))
      expect(got.flat()).toEqual([
        { type: "text", text: 'say "}" and ] \\ ok' },
        { type: "question", text: "Why?" },
      ])
    }
  })
  it("gives each piece before the next one's text has arrived", () => {
    const s = new PieceScanner()
    const cut = args.indexOf('{"type":"question"')
    expect(s.push(args.slice(0, cut + 5))).toHaveLength(1)
  })
  it("does not take `taught` or other arrays for pieces", () => {
    const s = new PieceScanner()
    expect(s.push('{"taught":[{"a":1}],"pieces":[]}')).toEqual([])
  })
  it("returns an unreadable piece as such", () => {
    const s = new PieceScanner()
    expect(s.push('{"pieces":[{"type":"text","text":oops}]}')).toEqual([
      { unreadable: '{"type":"text","text":oops}' },
    ])
  })
})
