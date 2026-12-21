import { describe, expect, it } from "vitest"

import { SURE_FIT } from "@/lib/diagram/fixtures"
import { layoutDiagram, type DiagramInput } from "@/lib/diagram/layout"
import { BOX_WORDS, SMALL_WORDS, widthOf } from "@/lib/diagram/width"

import { readInstructions } from "./instructions"

// D160: the tutor is told how a diagram's words are counted, the limits, and
// the widths sure to fit, in every instruction file that may write a diagram.
// The numbers are read from each file, so the line and the layout cannot drift.

const KINDS = ["lesson", "meeting"] as const

function line(kind: (typeof KINDS)[number]): string {
  const found = readInstructions(kind)
    .split("\n")
    .filter((l) => l.includes("A diagram's words are counted by width"))
  expect(found).toHaveLength(1)
  return found[0].replace(/^- /, "")
}

function numbers(kind: (typeof KINDS)[number]) {
  const l = line(kind)
  const limits = l.match(
    /in a box or on an arrow are at most (\d+) wide, and in a small box at most (\d+);/
  )
  const sure = l.match(
    /words (\d+) wide with no small boxes, or words (\d+) wide with small boxes (\d+) wide, with no words on the arrows/
  )
  const example = l.match(
    /so (\d+) wide is (\d+) Chinese characters or (\d+) letters/
  )
  expect(limits).not.toBeNull()
  expect(sure).not.toBeNull()
  expect(example).not.toBeNull()
  return {
    box: Number(limits![1]),
    small: Number(limits![2]),
    sure: [
      [Number(sure![1]), 0],
      [Number(sure![2]), Number(sure![3])],
    ],
    example: example!.slice(1, 4).map(Number),
  }
}

const HAN = "的一是在不了有和人这中大为上个国"
const han = (n: number) => HAN.slice(0, n)

/** Words exactly `w` wide that end in a full-width colon (2 wide), as the count says. */
const withColon = (w: number) => han((w - 2) / 2) + "："

const reason = (d: DiagramInput) => {
  const l = layoutDiagram(d, { maxTries: 1 })
  return l.kind === "description" ? l.reason : "drawn"
}
const box = (words: string, small?: string): DiagramInput => ({
  boxes: [
    {
      id: "a",
      words,
      ...(small === undefined ? {} : { small: { words: small } }),
    },
    { id: "b", words: "b" },
  ],
  arrows: [{ from: "a", to: "b" }],
})
const arrow = (words: string): DiagramInput => ({
  boxes: [
    { id: "a", words: "a" },
    { id: "b", words: "b" },
  ],
  arrows: [{ from: "a", to: "b", words }],
})

describe("the width line of the instructions (D160)", () => {
  it("is the same in the lesson and in the meeting", () => {
    expect(line("meeting")).toBe(line("lesson"))
  })

  for (const kind of KINDS) {
    describe(`${kind}.md`, () => {
      it("says the count widthOf makes: 2 for a Chinese, Japanese or Korean character, a full-width mark or an emoji, 1 for any other", () => {
        expect(line(kind)).toContain(
          "a Chinese, Japanese or Korean character, a full-width punctuation mark or an emoji is 2 wide, and any other character is 1"
        )
        for (const ch of ["中", "あ", "한", "：", "，", "。", "😀"])
          expect(widthOf(ch), ch).toBe(2)
        for (const ch of ["a", "Z", "7", " ", ":", ",", "."])
          expect(widthOf(ch), ch).toBe(1)
        const [w, chinese, letters] = numbers(kind).example
        expect(widthOf(han(chinese))).toBe(w)
        expect(widthOf("n".repeat(letters))).toBe(w)
      })

      it("gives the limits of the layout", () => {
        const n = numbers(kind)
        expect(n.box).toBe(BOX_WORDS)
        expect(n.small).toBe(SMALL_WORDS)
      })

      it("gives the widths sure to fit, which the chains and stars test draws", () => {
        expect(numbers(kind).sure).toEqual(SURE_FIT.map((p) => [...p]))
      })

      it("is where the layout gives up: words at a limit are tried, one character more is not", () => {
        const n = numbers(kind)
        // A full-width colon counts 2, so these words are exactly at the limit.
        const atBox = withColon(n.box)
        const atSmall = withColon(n.small)
        expect(widthOf(atBox)).toBe(n.box)
        expect(widthOf(atSmall)).toBe(n.small)
        expect(reason(box(atBox))).not.toBe("words-too-wide")
        expect(reason(box(atBox + "a"))).toBe("words-too-wide")
        expect(reason(box("a", atSmall))).not.toBe("words-too-wide")
        expect(reason(box("a", atSmall + "a"))).toBe("words-too-wide")
        expect(reason(arrow(atBox))).not.toBe("words-too-wide")
        expect(reason(arrow(atBox + "a"))).toBe("words-too-wide")
      })
    })
  }
})
