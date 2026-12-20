import { describe, expect, it } from "vitest"

import { readInstructions } from "./instructions"

import { checkPiece, PIECE_SCHEMAS, PieceScanner } from "./pieces"
import realOutlines from "./real-outlines.json"
import { countText } from "./text-count"

const none = new Set<string>()
const ok = (r: ReturnType<typeof checkPiece>) => r.ok

describe("countText", () => {
  it("counts code points and a line break as one", () => {
    expect(countText("懂𠮷")).toBe(2)
    expect(countText("a\r\nb")).toBe(3)
    expect(countText("a\rb\nc")).toBe(5)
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
  it("saves words that are too wide as they are (D5)", () => {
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

// The tool's definition of a piece against the check (D151). A value is made
// from the definition alone; the check must take it, and must refuse it when
// a required field is taken out or given the wrong type.
type Schema = {
  type?: string
  const?: string
  enum?: readonly string[]
  properties?: Record<string, Schema>
  required?: readonly string[]
  items?: Schema
  minItems?: number
}
const sample = (s: Schema, ids: string[] = []): unknown => {
  if (s.const) return s.const
  if (s.enum) return s.enum[0]
  switch (s.type) {
    case "string":
      return "words"
    case "number":
      return 30
    case "array":
      return Array.from({ length: s.minItems ?? 0 }, () =>
        sample(s.items!, ids)
      )
    default:
      return Object.fromEntries(
        Object.entries(s.properties ?? {})
          .filter(([k]) => k !== "point")
          .map(([k, v]) => [k, sample(v, ids)])
      )
  }
}
const wrong = (s: Schema): unknown => (s.type === "number" ? "7" : 7)

describe("the tool's definition of a piece", () => {
  for (const def of PIECE_SCHEMAS as readonly Schema[]) {
    const kind = def.properties!.type.const!
    // A diagram's arrows are checked against the ids of its boxes.
    const made = () => {
      const v = sample(def) as Record<string, unknown>
      if (kind === "diagram") {
        v.boxes = [{ id: "a", words: "A" }]
        v.arrows = [{ from: "a", to: "a" }]
      }
      return v
    }
    it(`${kind}: a piece made from the definition passes`, () => {
      expect(checkPiece(made(), none)).toMatchObject({ ok: true })
      for (const f of def.required!) expect(made()).toHaveProperty(f)
    })
    for (const field of def.required!.filter((f) => f !== "type"))
      it(`${kind}: ${field} is required by the check, as the definition says`, () => {
        const v = made()
        delete v[field]
        const r = checkPiece(v, none)
        expect(r.ok).toBe(false)
        if (!r.ok) expect(r.reason).toContain(field)
      })
    for (const [field, fs] of Object.entries(def.properties!).filter(
      ([f]) => f !== "type" && f !== "point"
    ))
      it(`${kind}: ${field} of another type is refused, as the definition says`, () => {
        const r = checkPiece({ ...made(), [field]: wrong(fs) }, none)
        expect(r.ok).toBe(false)
      })
    it(`${kind}: every field the check reads is in the definition`, () => {
      // A field the definition does not name is dropped by the check.
      const r = checkPiece({ ...made(), invented: 1 }, none)
      expect(r).toMatchObject({ ok: true })
      if (r.ok) expect("invented" in r.piece).toBe(false)
    })
  }

  it("names point as a field of every kind", () => {
    for (const def of PIECE_SCHEMAS as readonly Schema[])
      expect(Object.keys(def.properties!)).toContain("point")
  })
})

describe("the outlines a real tutor sent in SC-010 (D151)", () => {
  it("are still refused, and the reason names left_out and its type", () => {
    expect(realOutlines).toHaveLength(7)
    for (const { piece } of realOutlines) {
      const r = checkPiece(piece, none)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.reason).toBe("An outline needs left_out (string)")
    }
  })
  it("pass once the one field is spelled and typed as defined", () => {
    for (const { piece } of realOutlines) {
      const { leftOut, ...rest } = piece as Record<string, unknown>
      const left =
        typeof leftOut === "string" ? leftOut : (leftOut as string[]).join("; ")
      expect(
        checkPiece({ ...rest, left_out: left, leftOut: undefined }, none)
      ).toMatchObject({ ok: true })
    }
  })
})

describe("the first word of a turn that shows an outline (D152)", () => {
  it("is asked of the tutor in the meeting and in the lesson", () => {
    for (const kind of ["meeting", "lesson"] as const)
      expect(readInstructions(kind)).toMatch(
        /one short `text` piece[^.]*never make the outline the first piece of a turn/
      )
  })
})
