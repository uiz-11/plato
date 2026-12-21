import { describe, expect, it } from "vitest"

import { words } from "@/lib/words"
import { rowsOfB } from "@/test/wireframes-b"

import { blockWords, type SubjectBlock } from "./today"

// v2.1 T002, D22 and D23: the 20 sentences after a lesson (12 on Today, 8 on
// the subject's bar) are the wireframes' own lines. The expectations are
// read from B4 and B5, not from the table in `today.ts`, so a swap of two
// of its keys is seen (the mutation below). The English of each cell is the
// wireframes' C table; its Chinese is whatever B's row with that English says.

const KINDS = [
  "going",
  "usage_limit",
  "cannot_use",
  "could_not_finish",
] as const
const CELLS = ["both", "next", "note"] as const

const T = "this lesson"
const EN: Record<
  (typeof KINDS)[number],
  Record<(typeof CELLS)[number], string>
> = {
  going: {
    both: `Your tutor is writing your note and preparing ${T}. You can close Plato.`,
    next: `Your tutor is preparing ${T}. You can close Plato.`,
    note: "Your tutor is writing your note. You can close Plato.",
  },
  usage_limit: {
    both: `ChatGPT usage limit reached before your tutor finished your note and ${T}. Manage usage`,
    next: `ChatGPT usage limit reached before your tutor finished preparing ${T}. Manage usage`,
    note: "ChatGPT usage limit reached before your tutor finished your note. Manage usage",
  },
  cannot_use: {
    both: `Plato can’t use your ChatGPT account, so your note and ${T} aren’t finished. Open Settings`,
    next: `Plato can’t use your ChatGPT account, so ${T} isn’t prepared. Open Settings`,
    note: "Plato can’t use your ChatGPT account, so your note isn’t finished. Open Settings",
  },
  could_not_finish: {
    both: `Your tutor couldn’t finish your note and ${T}.`,
    next: `Your tutor couldn’t prepare ${T}.`,
    note: "Your tutor couldn’t finish your note.",
  },
}

const LINK = {
  usage_limit: "manageUsage",
  cannot_use: "openSettings",
} as const

function block(kind: (typeof KINDS)[number], cell: (typeof CELLS)[number]) {
  return {
    row: kind === "going" ? "going" : "stopped",
    left: cell,
    failure: kind === "going" ? null : kind,
    number: 2,
  } as unknown as SubjectBlock
}

const B = rowsOfB()
const rowOf = (section: string, en: string) => {
  const rows = B.filter((r) => r.section === section && r.en === en)
  expect(rows, `${section}: ${en}`).toHaveLength(1)
  return rows[0]
}

describe.each(["en", "zh"] as const)(
  "the sentences after a lesson in %s",
  (lang) => {
    const w = words(lang)
    const cells = KINDS.flatMap((k) => CELLS.map((c) => [k, c] as const))

    it.each(cells)(
      "Today, %s, %s: B4's line, its link split off the end",
      (k, c) => {
        const row = rowOf("B4", EN[k][c])
        const want = lang === "en" ? row.en : row.zh
        const got = blockWords(w, block(k, c), "today")
        expect(got.link).toBe(
          k === "going" || k === "could_not_finish" ? null : LINK[k]
        )
        const ending =
          got.link === "manageUsage"
            ? w["connections.manageUsage"]
            : got.link === "openSettings"
              ? w["underBox.openSettings"]
              : ""
        expect(want.endsWith(ending)).toBe(true)
        expect(got.text + (lang === "en" && ending ? " " : "") + ending).toBe(
          want
        )
      }
    )

    it.each(cells)(
      "the bar, %s, %s: B5's line (lesson 2), or B4's for a note alone",
      (k, c) => {
        const en = EN[k][c].replace(T, "lesson 2")
        const row = rowOf(c === "note" ? "B4" : "B5", en)
        const want = lang === "en" ? row.en : row.zh
        const got = blockWords(w, block(k, c), "bar")
        const ending =
          got.link === "manageUsage"
            ? w["connections.manageUsage"]
            : got.link === "openSettings"
              ? w["underBox.openSettings"]
              : ""
        expect(got.text + (lang === "en" && ending ? " " : "") + ending).toBe(
          want
        )
      }
    )

    it("the bar's number is the block's: lesson 5 says 5 (and 第 5 课)", () => {
      const b = { ...block("going", "next"), number: 5 } as SubjectBlock
      const text = blockWords(w, b, "bar").text
      expect(text).toContain(lang === "en" ? "lesson 5" : "第 5 课")
    })
  }
)

it("a sentence with a link that does not end with the link's words is refused", () => {
  const w = { ...words("en"), "connections.manageUsage": "Other" }
  expect(() => blockWords(w, block("usage_limit", "both"), "today")).toThrow(
    /must end with the link/
  )
})
