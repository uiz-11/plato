import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { entry, lesson, subject, turn, type EntryKind } from "@/lib/db/schema"

import { listSubjects, MAX_LINE } from "./subjects"

let dir: string
let db: Db
let seq: number
const at = (n: number) => Date.UTC(2026, 11, 24, 10, n)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-subjects-"))
  db = openDb(join(dir, "plato.db"))
  migrate(db)
  seq = 0
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function chat(
  id: string,
  {
    name = null as string | null,
    made = 0,
    session = "s" as string | null,
  } = {}
) {
  db.insert(subject)
    .values({ id, name, createdAt: at(made), lastWorkedAt: at(made) })
    .run()
  db.insert(lesson)
    .values({
      id: `c-${id}`,
      subjectId: id,
      number: 1,
      sessionId: session,
      createdAt: at(made),
    })
    .run()
}

function turnOf(id: string) {
  const turnId = `t${++seq}`
  db.insert(turn)
    .values({
      id: turnId,
      lessonId: `c-${id}`,
      seq,
      afterEntryId: 0,
      state: "done",
      startedAt: at(0),
    })
    .run()
  return turnId
}

const say = (id: string, text: string, minute: number) =>
  db
    .insert(entry)
    .values({
      lessonId: `c-${id}`,
      who: "learner",
      kind: "text",
      body: JSON.stringify({ text }),
      createdAt: at(minute),
    })
    .run()

const answer = (
  id: string,
  turnId: string,
  minute: number,
  text: string,
  kind: EntryKind = "text"
) =>
  db
    .insert(entry)
    .values({
      lessonId: `c-${id}`,
      who: "tutor",
      kind,
      body: JSON.stringify(
        kind === "diagram" ? { description: text } : { text }
      ),
      turnId,
      createdAt: at(minute),
    })
    .run()

const only = () => listSubjects(db)[0].last

describe("the list of subjects (T008)", () => {
  it("lists a subject with no message at the time it was made", () => {
    chat("a", { made: 3 })
    expect(listSubjects(db)).toEqual([
      { id: "a", chatId: "c-a", name: null, at: at(3), last: null },
    ])
  })

  it("leaves out a subject with no chat", () => {
    chat("old", { session: null })
    chat("a")
    expect(listSubjects(db).map((r) => r.id)).toEqual(["a"])
  })

  it("puts the latest message first, from either side", () => {
    chat("a", { name: "Rust", made: 0 })
    chat("b", { made: 1 })
    chat("new", { made: 4 })
    say("a", "one", 2)
    say("b", "two", 3)
    expect(listSubjects(db).map((r) => r.id)).toEqual(["new", "b", "a"])
    answer("a", turnOf("a"), 5, "three")
    expect(listSubjects(db).map((r) => r.id)).toEqual(["a", "new", "b"])
    expect(listSubjects(db)[0]).toMatchObject({ name: "Rust", at: at(5) })
  })

  it("shows the learner's words as typed, on one line", () => {
    chat("a")
    say("a", "why does  `Vec<T>`\n\n**move**?", 1)
    expect(only()).toEqual({
      by: "learner",
      text: "why does `Vec<T>` **move**?",
    })
  })

  it("cuts a long message", () => {
    chat("a")
    say("a", "课".repeat(MAX_LINE + 5), 1)
    expect(only()).toEqual({ by: "learner", text: "课".repeat(MAX_LINE) })
  })

  it("says picture when the learner's message has no words", () => {
    chat("a")
    say("a", "", 1)
    expect(only()).toEqual({ by: "learner", kind: "picture" })
  })

  it("reads the teacher's Markdown for its words", () => {
    chat("a")
    answer(
      "a",
      turnOf("a"),
      1,
      "## So\n\n**`push`** can fail when $$n > 4$$, see [the book](https://x.test) <b>\n\n- one\n- two\n\n```rust\nfn main() {}\n```\n\n$$\nx = 1\n$$\n\n> $5 and $6"
    )
    expect(only()).toEqual({
      by: "teacher",
      text: "So push can fail when n > 4, see the book <b> one two $5 and $6",
    })
  })

  it("leaves a table out and shows the words around it (FR-004)", () => {
    chat("a")
    answer(
      "a",
      turnOf("a"),
      1,
      "Side by side:\n\n| Type | Fits |\n|---|---|\n| **String** | text you change |\n\nWhich one?"
    )
    expect(only()).toEqual({
      by: "teacher",
      text: "Side by side: Which one?",
    })
  })

  it("shows the last piece of the answer that has words", () => {
    chat("a")
    const first = turnOf("a")
    answer("a", first, 1, "an older answer")
    const t = turnOf("a")
    answer("a", t, 2, "first")
    answer("a", t, 3, "which **one**?", "question")
    answer("a", t, 4, "two boxes", "diagram")
    answer("a", t, 5, "```\ncode\n```")
    expect(only()).toEqual({ by: "teacher", text: "which one?" })
  })

  it.each([
    ["diagram", "diagram" as const, "boxes"],
    ["code", "text" as const, "```rust\nfn main() {}\n```"],
    ["formula", "text" as const, "$$\nx = 1\n$$"],
    [
      "table",
      "text" as const,
      "| Type | Fits |\n|---|---|\n| `half` | $$n$$ |",
    ],
  ])("says %s when the answer has no words", (word, kind, text) => {
    chat("a")
    const before = turnOf("a")
    answer("a", before, 1, "words of the answer before")
    const t = turnOf("a")
    answer("a", t, 2, "```\nfirst\n```")
    answer("a", t, 3, text, kind)
    expect(only()).toEqual({ by: "teacher", kind: word })
  })
})
