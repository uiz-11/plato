import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { COURSE_TABLES, KEPT_TABLES, V2_TABLES } from "@/lib/upgrade/courses"
import { createTestDb } from "@/test/db"

import type { Db } from "./client"
import { migrate } from "./migrate"
import { settings } from "./schema"

let t: ReturnType<typeof createTestDb>
let db: Db
beforeEach(() => {
  t = createTestDb()
  db = t.db
})
afterEach(() => t.close())

describe("database", () => {
  it("creates every table in §6", () => {
    const tables = db.$client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name"
      )
      .pluck()
      .all()
    expect(tables).toEqual([
      "answer_note",
      "attempt",
      "build",
      "build_activity",
      "build_notice",
      "build_stage",
      "build_step",
      "chatgpt_connection",
      "chatgpt_registration",
      "concept_schedule",
      "course_request",
      "draft",
      "entry",
      "guess_answer",
      "lesson",
      "lesson_note",
      "lesson_progress",
      "lookup",
      "picture",
      "point",
      "review",
      "session",
      "settings",
      "shown_up_day",
      "source",
      "subject",
      "turn",
      "tutor_memory",
    ])
  })

  it("has every table on a list of lib/upgrade/courses", () => {
    const tables = db.$client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .pluck()
      .all()
    expect(tables).toEqual(
      [...COURSE_TABLES, ...KEPT_TABLES, ...V2_TABLES].sort()
    )
  })

  it("turns on WAL and foreign keys", () => {
    expect(db.$client.pragma("journal_mode", { simple: true })).toBe("wal")
    expect(db.$client.pragma("foreign_keys", { simple: true })).toBe(1)
  })

  it("is idempotent when migrations run again", () => {
    expect(() => migrate(db)).not.toThrow()
  })

  it("seeds the one settings row with defaults", () => {
    expect(db.select().from(settings).all()).toEqual([
      {
        id: 1,
        sessionMinutes: 15,
        hideTimer: false,
        language: "en",
        updatedAt: 0,
      },
    ])
  })

  it("rejects a second settings row and unknown session lengths", () => {
    expect(() =>
      db.insert(settings).values({ id: 2, updatedAt: 1 }).run()
    ).toThrow(/CHECK/)
    expect(() =>
      db.$client.prepare("UPDATE settings SET session_minutes = 7").run()
    ).toThrow(/CHECK/)
  })
})
