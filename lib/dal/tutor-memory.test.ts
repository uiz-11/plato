import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { openDb, type Db } from "../db/client"
import { migrate } from "../db/migrate"
import { tutorMemory } from "../db/schema"
import { readPreferences, replacePreferences } from "./tutor-memory"

// Save on the Preferences tab (v2 D54, D58): the texts given, all or none.

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-prefs-"))
  db = openDb(join(dir, "plato.db"))
  migrate(db)
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const row = (kind: "learner" | "notes") =>
  db
    .select()
    .from(tutorMemory)
    .all()
    .find((r) => r.kind === kind)!
const a = (n: number) => "a".repeat(n)

describe("replacePreferences", () => {
  it("starts with two empty texts", () => {
    expect(readPreferences(db)).toEqual({ learner: "", notes: "" })
  })
  it("replaces both texts, with line breaks stored as \\n", () => {
    const r = replacePreferences({ learner: "x\r\ny", notes: "z" }, db, 5)
    expect(r).toEqual({ ok: true, learner: "x\ny", notes: "z" })
    expect(readPreferences(db)).toEqual({ learner: "x\ny", notes: "z" })
    expect(row("learner").updatedAt).toBe(5)
  })
  it("saves exactly 2,000 characters in each box", () => {
    expect(
      replacePreferences({ learner: a(2000), notes: "懂".repeat(2000) }, db).ok
    ).toBe(true)
    expect(readPreferences(db).notes).toBe("懂".repeat(2000))
  })
  it("refuses 2,001, saving neither, and says by how many", () => {
    replacePreferences({ learner: "before", notes: "before" }, db)
    const r = replacePreferences({ learner: a(2001), notes: "fine" }, db)
    expect(r).toEqual({ ok: false, tooLong: { learner: 1 } })
    expect(readPreferences(db)).toEqual({ learner: "before", notes: "before" })
    const both = replacePreferences(
      { learner: a(2143), notes: "𠮷".repeat(2002) },
      db
    )
    expect(both).toEqual({ ok: false, tooLong: { learner: 143, notes: 2 } })
    expect(readPreferences(db)).toEqual({ learner: "before", notes: "before" })
  })
  it("counts a line break as one, so 2,000 with breaks fits and 2,001 does not", () => {
    expect(
      replacePreferences({ learner: "\r\n".repeat(2000), notes: "" }, db).ok
    ).toBe(true)
    expect(
      replacePreferences({ learner: "\r\n".repeat(2001), notes: "" }, db).ok
    ).toBe(false)
  })
  it("keeps the tutor's lines the learner left whole, and drops the rest", () => {
    db.update(tutorMemory)
      .set({
        text: "mine\ntutor one\ntutor two",
        tutorLines: JSON.stringify(["tutor one", "tutor two"]),
      })
      .run()
    replacePreferences({ learner: "mine\ntutor one\nmy own", notes: "" }, db)
    expect(JSON.parse(row("learner").tutorLines)).toEqual(["tutor one"])
  })
  it("what the learner wrote wins over an update the tutor wrote meanwhile", () => {
    db.update(tutorMemory).set({ text: "tutor update" }).run()
    replacePreferences({ learner: "learner text", notes: "n" }, db)
    expect(readPreferences(db).learner).toBe("learner text")
  })
  it("leaves a text not given as it is, with its tutor lines", () => {
    db.update(tutorMemory)
      .set({
        text: "Prefers examples",
        tutorLines: JSON.stringify(["Prefers examples"]),
        updatedAt: 5,
      })
      .run()
    expect(replacePreferences({ notes: "Short steps" }, db, 9)).toEqual({
      ok: true,
      notes: "Short steps",
    })
    expect(row("learner")).toMatchObject({
      text: "Prefers examples",
      tutorLines: JSON.stringify(["Prefers examples"]),
      updatedAt: 5,
    })
    expect(row("notes")).toMatchObject({ text: "Short steps", updatedAt: 9 })
  })
})
