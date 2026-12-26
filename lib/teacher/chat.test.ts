import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { entry, lesson, subject, turn, type TurnState } from "@/lib/db/schema"

import {
  entriesSince,
  localTime,
  learnerWords,
  messageContent,
  messagesBefore,
  partBefore,
} from "./chat"

let dir: string
let db: Db
let seq: number
const at = (n: number) => Date.UTC(2026, 11, 24, 10, n)
const zone = "Asia/Shanghai"
const stamp = (n: number) =>
  `2026-12-24T18:${String(n).padStart(2, "0")}:00+08:00`

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-chat-"))
  db = openDb(join(dir, "plato.db"))
  migrate(db)
  seq = 0
  db.insert(subject)
    .values({ id: "s", createdAt: at(0), lastWorkedAt: at(0) })
    .run()
  db.insert(lesson)
    .values({
      id: "c",
      subjectId: "s",
      number: 1,
      sessionId: "one",
      createdAt: at(0),
    })
    .run()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const said = (text: string, minute: number) =>
  db
    .insert(entry)
    .values({
      lessonId: "c",
      who: "learner",
      kind: "text",
      body: JSON.stringify({ text }),
      createdAt: at(minute),
    })
    .returning({ id: entry.id })
    .get().id

/** A turn that starts now, after everything on the page. */
function call(id: string, state: TurnState = "running") {
  const after = partBefore(db, "c").at(-1)?.id ?? 0
  db.insert(turn)
    .values({
      id,
      lessonId: "c",
      seq: ++seq,
      afterEntryId: after,
      state,
      startedAt: at(0),
    })
    .run()
  return id
}

const piece = (turnId: string, text: string) =>
  db
    .insert(entry)
    .values({
      lessonId: "c",
      who: "tutor",
      kind: "text",
      body: JSON.stringify({ text }),
      turnId,
      createdAt: at(0),
    })
    .run()

function given(turnId: string, newSession = false) {
  const [first, words] = messageContent(db, turnId, {
    newSession,
    now: at(59),
    zone,
  })
  const [line, ...json] = (first as { text: string }).text.split("\n")
  expect(line).toBe("From Plato, about this message:")
  return {
    fields: JSON.parse(json.join("\n")),
    words: (words as { text: string }).text,
  }
}

describe("what a call is given (D51–D54)", () => {
  it("gives a first message with no field for what is absent", () => {
    said("  What is\n  a borrow?  ", 1)
    const { fields, words } = given(call("t"), true)
    expect(fields).toStrictEqual({
      subject_id: "s",
      subject_name: null,
      sent_at: stamp(1),
      now: stamp(59),
      previous_message_at: null,
      new_session: true,
    })
    expect(words).toBe("  What is\n  a borrow?  ")
  })

  it("gives the name, and the learner's message before this one", () => {
    said("a", 1)
    piece(call("t1", "done"), "A")
    db.update(subject).set({ name: "Rust" }).run()
    said("b", 2)
    expect(given(call("t2")).fields).toStrictEqual({
      subject_id: "s",
      subject_name: "Rust",
      sent_at: stamp(2),
      now: stamp(59),
      previous_message_at: stamp(1),
      new_session: false,
    })
  })

  it("carries every message without an answer after two failures", () => {
    said("a", 1)
    call("t1", "failed")
    said("b", 2)
    call("t2", "stopped")
    said("c", 3)
    const { fields, words } = given(call("t3"))
    expect(words).toBe("c")
    expect(fields.unanswered).toStrictEqual([
      { sent_at: stamp(1), text: "a" },
      { sent_at: stamp(2), text: "b" },
    ])
    expect(fields.last_answer).toStrictEqual({ state: "stopped", pieces: [] })
  })

  it("counts all a turn carried as answered once it has a piece", () => {
    said("a", 1)
    call("t1", "failed")
    said("b", 2)
    piece(call("t2", "failed"), "half")
    said("c", 3)
    const { fields } = given(call("t3"))
    expect(fields).not.toHaveProperty("unanswered")
    expect(fields.last_answer).toStrictEqual({
      state: "failed",
      pieces: [{ type: "text", text: "half" }],
    })
  })

  it("keeps the pieces still on the page when Try again failed too", () => {
    said("before", 1)
    piece(call("t0", "done"), "old")
    said("a", 2)
    piece(call("t1", "failed"), "half")
    call("t2", "failed")
    const { fields, words } = given(call("t3"))
    expect(words).toBe("a")
    expect(fields.sent_at).toBe(stamp(2))
    expect(fields.previous_message_at).toBe(stamp(1))
    expect(fields.last_answer.pieces).toStrictEqual([
      { type: "text", text: "half" },
    ])
    expect(fields).not.toHaveProperty("unanswered")
  })

  it("says nothing of a stopped answer once a later one finished", () => {
    said("a", 1)
    call("t1", "stopped")
    said("b", 2)
    piece(call("t2", "done"), "B")
    said("c", 3)
    const { fields } = given(call("t3"))
    expect(fields).not.toHaveProperty("last_answer")
    expect(fields).not.toHaveProperty("unanswered")
  })
})

describe("local time (D51)", () => {
  it.each([
    ["UTC", "2026-12-24T10:00:00+00:00"],
    ["America/St_Johns", "2026-12-24T06:30:00-03:30"],
    ["Asia/Kathmandu", "2026-12-24T15:45:00+05:45"],
  ])("writes %s with its offset", (name, text) => {
    expect(localTime(at(0) + 999, name)).toBe(text)
  })
})

describe("reading in parts (D42)", () => {
  it("reads one chat alone", () => {
    said("mine", 1)
    db.insert(lesson)
      .values({
        id: "d",
        subjectId: "s",
        number: 2,
        sessionId: "two",
        endedAt: 1,
        createdAt: at(0),
      })
      .run()
    db.insert(entry)
      .values({
        lessonId: "d",
        who: "learner",
        kind: "text",
        body: JSON.stringify({ text: "another's" }),
        createdAt: at(1),
      })
      .run()
    expect(partBefore(db, "c").map((e) => e.id)).toEqual([1])
    expect(entriesSince(db, "c", 0).map((e) => e.id)).toEqual([1])
    expect([...messagesBefore(db, "c", zone)].map((m) => m.text)).toEqual([
      "mine",
    ])
    expect([...learnerWords(db, "c")]).toEqual(["mine"])
    expect(given(call("t")).words).toBe("mine")
  })

  it("reads 2,000 messages in parts while new ones arrive", () => {
    // All in one millisecond: the order is by id.
    db.transaction(() => {
      for (let i = 0; i < 2000; i++) said(String(i), 1)
    })
    const read: number[] = []
    let before: number | undefined
    for (;;) {
      const part = partBefore(db, "c", before)
      if (!part.length) break
      expect(part.length).toBeLessThanOrEqual(50)
      read.unshift(...part.map((e) => e.id))
      before = part[0].id
      if (read.length < 500) said("new", 1)
    }
    expect(read).toHaveLength(2000)
    expect(new Set(read).size).toBe(2000)
    expect(read).toStrictEqual([...read].sort((a, b) => a - b))
  })

  it("gives the teacher the newest first, a diagram in words", () => {
    said("see https://example.com", 1)
    const t = call("t", "done")
    db.insert(entry)
      .values({
        lessonId: "c",
        who: "tutor",
        kind: "diagram",
        body: JSON.stringify({ description: "a to b", boxes: [] }),
        turnId: t,
        createdAt: at(2),
      })
      .run()
    for (let i = 0; i < 60; i++) said(String(i), 3)
    const all = [...messagesBefore(db, "c", zone)]
    expect(all.map((m) => m.id)).toStrictEqual(
      Array.from({ length: 62 }, (_, i) => 62 - i)
    )
    expect(all.at(-2)).toStrictEqual({
      id: 2,
      at: stamp(2),
      who: "teacher",
      text: "a to b",
      pictures: [],
    })
    expect([...messagesBefore(db, "c", zone, 2)].map((m) => m.id)).toEqual([1])
    expect([...learnerWords(db, "c")][0]).toBe("see https://example.com")
    expect([...learnerWords(db, "c")]).toHaveLength(61)
  })
})
