import { describe, expect, it } from "vitest"

import { readInstructions } from "./instructions"

import { checkPiece, PIECE_SCHEMAS, PieceScanner } from "./pieces"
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
  enum?: readonly string[]
  properties?: Record<string, Schema>
  required?: readonly string[]
  items?: Schema
  minItems?: number
  maxItems?: number
}
type Path = (string | number)[]
let boxNo = 0
// A value made from the definition alone: every field it names, an array at
// its least length (or `n` long where asked). Box ids are made unique.
const sample = (s: Schema, key = "", n?: number): unknown => {
  if (s.enum) return s.enum[0]
  switch (s.type) {
    case "string":
      return key === "id" ? `box${boxNo++}` : "words"
    case "number":
      return 30
    case "array":
      return Array.from({ length: n ?? s.minItems ?? 0 }, () =>
        sample(s.items!, key)
      )
    default:
      return Object.fromEntries(
        Object.entries(s.properties ?? {})
          .filter(([k]) => k !== "point")
          .map(([k, v]) => [k, sample(v, k)])
      )
  }
}
const made = (def: Schema, kind: string) => {
  const v = sample(def) as Record<string, unknown>
  if (kind === "diagram") {
    const id = (v.boxes as { id: string }[])[0].id
    v.arrows = [{ from: id, to: id }]
  }
  return v
}
type Rec = Record<string | number, unknown>
const getAt = (v: unknown, path: Path): Rec =>
  path.reduce<unknown>((o, k) => (o as Rec)[k], v) as Rec
// Every object, array and string of the definition, with the path of its
// first instance in a made value.
const nodes = (s: Schema, path: Path = []): { s: Schema; path: Path }[] => [
  { s, path },
  ...Object.entries(s.properties ?? {})
    .filter(([k]) => k !== "point")
    .flatMap(([k, v]) => nodes(v, [...path, k])),
  ...(s.items ? nodes(s.items, [...path, 0]) : []),
]
const fresh = (def: Schema, kind: string, path: Path, n: number) => {
  // `n` items at `path` (an array), made again from the definition.
  const v = made(def, kind)
  const node = nodes(def).find((x) => x.path.join() === path.join())!
  const parent = getAt(v, path.slice(0, -1))
  parent[path[path.length - 1]] = sample(
    node.s,
    String(path[path.length - 1]),
    n
  )
  if (kind === "diagram" && path[0] === "boxes" && n > 0) {
    const id = (v.boxes as { id: string }[])[0].id
    v.arrows = [{ from: id, to: id }]
  }
  return v
}

describe("the tool's definition of a piece", () => {
  for (const def of PIECE_SCHEMAS as readonly Schema[]) {
    const kind = def.properties!.type.enum![0]
    it(`${kind}: a piece made from the definition passes`, () => {
      expect(checkPiece(made(def, kind), none)).toMatchObject({ ok: true })
    })
    it(`${kind}: a field the definition does not name is dropped`, () => {
      const r = checkPiece({ ...made(def, kind), invented: 1 }, none)
      expect(r).toMatchObject({ ok: true })
      if (r.ok) expect("invented" in r.piece).toBe(false)
    })
    for (const { s, path } of nodes(def)) {
      const where = path.join(".") || "(piece)"
      // Each field: taken out, the check refuses exactly when the definition
      // requires it; and it names the field of a top-level one.
      for (const [field] of Object.entries(s.properties ?? {}).filter(
        ([k]) => k !== "point" && !(path.length === 0 && k === "type")
      ))
        it(`${kind}: ${where}.${field} is required by the check exactly as the definition says`, () => {
          const v = made(def, kind)
          delete getAt(v, path)[field]
          const r = checkPiece(v, none)
          expect(r.ok).toBe(!s.required!.includes(field))
          if (!r.ok && path.length === 0) expect(r.reason).toContain(field)
        })
      // Each field: another type is refused.
      if (path.length > 0 && s.type)
        it(`${kind}: ${where} of another type is refused`, () => {
          const v = made(def, kind)
          const at = getAt(v, path.slice(0, -1))
          at[path[path.length - 1]] = s.type === "number" ? "7" : 7
          expect(checkPiece(v, none).ok).toBe(false)
        })
      // Each array: its limits are the check's.
      if (s.type === "array") {
        if (s.maxItems !== undefined)
          it(`${kind}: ${where} takes ${s.maxItems} items and refuses ${s.maxItems + 1}`, () => {
            expect(
              checkPiece(fresh(def, kind, path, s.maxItems!), none).ok
            ).toBe(true)
            expect(
              checkPiece(fresh(def, kind, path, s.maxItems! + 1), none).ok
            ).toBe(false)
          })
        if (s.minItems)
          it(`${kind}: ${where} refuses ${s.minItems - 1} items`, () => {
            expect(
              checkPiece(fresh(def, kind, path, s.minItems! - 1), none).ok
            ).toBe(false)
          })
      }
      // Each enumeration: each value is taken, any other is refused.
      if (s.enum && path.length > 0) {
        for (const value of s.enum)
          it(`${kind}: ${where} takes ${value}`, () => {
            const v = made(def, kind)
            getAt(v, path.slice(0, -1))[path[path.length - 1]] = value
            expect(checkPiece(v, none).ok).toBe(true)
          })
        it(`${kind}: ${where} refuses another value`, () => {
          const v = made(def, kind)
          getAt(v, path.slice(0, -1))[path[path.length - 1]] = "loud"
          expect(checkPiece(v, none).ok).toBe(false)
        })
      }
    }
  }

  it("names point as a field of every kind", () => {
    for (const def of PIECE_SCHEMAS as readonly Schema[])
      expect(Object.keys(def.properties!)).toContain("point")
  })
})

// What the real tutor sent in SC-010, in shape: `leftOut` where the check wants
// `left_out`, a list where it wants a string, or both (D151).
const wrongOutlines = [
  { points: ["a", "b"], leftOut: ["x", "y"], minutes: 50 },
  { points: ["a", "b"], leftOut: "x", minutes: 50 },
  { points: ["a", "b"], leftOut: ["x"], left_out: ["x"], minutes: 50 },
]

describe("the outlines a real tutor sent in SC-010 (D151)", () => {
  it("are refused, and the reason names left_out and its type", () => {
    for (const o of wrongOutlines) {
      const r = checkPiece({ type: "outline", ...o }, none)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.reason).toBe("An outline needs left_out (string)")
    }
  })
  it("pass once the one field is spelled and typed as defined", () => {
    expect(
      checkPiece(
        { type: "outline", points: ["a", "b"], left_out: "x", minutes: 50 },
        none
      )
    ).toMatchObject({ ok: true })
  })
})

describe("the first word of a turn that shows an outline (D151)", () => {
  it("is asked of the tutor in the meeting and in the lesson", () => {
    for (const kind of ["meeting", "lesson"] as const)
      expect(readInstructions(kind)).toMatch(
        /one `text` piece of a single sentence, at most 100 characters,[^.]*never make the outline the first piece of a turn/
      )
  })
})
