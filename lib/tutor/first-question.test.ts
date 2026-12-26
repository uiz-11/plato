import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { Db } from "@/lib/db/client"
import { createTestDb } from "@/test/db"

import { entriesAfter } from "../teacher/lessons"
import { seedV2 } from "./seed"

// v2.1 T002, D33: the tutor's first question is saved in English, as a tutor
// question with no turn, and only that entry is marked `own`, so the page
// shows it from the word list. Every other entry is shown as it was saved.

let t: ReturnType<typeof createTestDb>
let db: Db
beforeEach(() => {
  t = createTestDb()
  db = t.db
})
afterEach(() => t.close())

const SAVED = "What do you want to learn?"

describe("which entries are marked own", () => {
  function entries() {
    seedV2(db, {
      subjects: [
        {
          id: "s1",
          lessons: [
            {
              id: "l1",
              number: 1,
              turns: [{ id: "t1", state: "done" }],
              entries: [
                // The first question: no turn.
                { who: "tutor", kind: "question", text: SAVED },
                // The same words, but a turn's own: shown as saved.
                { who: "tutor", kind: "question", text: SAVED, turn: "t1" },
                // No turn, but not a question: shown as saved.
                { who: "tutor", kind: "text", text: SAVED },
                // The learner's own words, the same text.
                { who: "learner", kind: "text", text: SAVED },
              ],
            },
          ],
        },
      ],
    })
    return entriesAfter(db, "l1", 0)
  }

  it("marks the tutor's question that has no turn, and nothing else", () => {
    expect(entries().map((e) => e.own === true)).toEqual([
      true,
      false,
      false,
      false,
    ])
  })

  it("leaves the saved text as it was", () => {
    expect(entries().map((e) => e.text)).toEqual([SAVED, SAVED, SAVED, SAVED])
  })
})

it("nothing under lib/tutor that builds a request reads the language or the list", () => {
  const dir = join(process.cwd(), "lib/tutor")
  const files = readdirSync(dir).filter(
    (f) => f.endsWith(".ts") && !f.endsWith(".test.ts")
  )
  const readers = new Set([
    "today.ts", // the block's words for the page (D22)
    "title.ts", // the lesson page's header (D20)
    "under-box.ts", // the line under the box (D24)
  ])
  const bad = files.filter(
    (f) =>
      !readers.has(f) &&
      /from "@\/lib\/words(\/saved)?"/.test(readFileSync(join(dir, f), "utf8"))
  )
  expect(bad).toEqual([])
  // Positive control: the three that do read it are seen.
  for (const f of readers)
    expect(readFileSync(join(dir, f), "utf8")).toMatch(/@\/lib\/words/)
})
