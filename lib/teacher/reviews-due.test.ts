import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { eq } from "drizzle-orm"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { lesson, review, subject } from "@/lib/db/schema"
import { learningDay } from "@/lib/engine/day"
import { reviewsDue, reviewsWord } from "@/lib/teacher/reviews-due"

import { chatOf } from "./actions"
import { deleteSubject } from "./delete-subject"
import { listSubjects } from "./subjects"

const HEAD = "知识点 | 上次日期 | 结果 | 间隔 | 下次日期 | 出自哪节"
const DAY = "2027-01-08"
const row = (next: string) => `x | 2027-01-01 | 对 | 7 | ${next} | L1`
const file = (...lines: string[]) => lines.join("\n") + "\n"

describe("the subjects and Reviews", () => {
  const dirs: string[] = []
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })

  let db: Db
  let classroom: string
  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "plato-reviews-"))
    dirs.push(dir)
    db = openDb(join(dir, "plato.db"))
    migrate(db)
    classroom = join(dir, "classroom")
    mkdirSync(classroom)
  })

  function add(id: string) {
    db.insert(subject).values({ id, createdAt: 1, lastWorkedAt: 1 }).run()
    db.insert(lesson)
      .values({
        id: `${id}-chat`,
        subjectId: id,
        number: 1,
        sessionId: id,
        createdAt: 1,
      })
      .run()
  }
  const folder = (id: string) => {
    const at = join(classroom, "subjects", id)
    mkdirSync(at, { recursive: true })
    return at
  }
  const put = (id: string, text: string) =>
    writeFileSync(join(folder(id), "reviews.md"), text)
  const due = () => reviewsDue(db, classroom, DAY).sort()
  const began = (at: string) =>
    db
      .insert(review)
      .values({
        id: at,
        lessonId: "reviews",
        firstEntryId: 1,
        beganAt: Date.parse(at),
        endedAt: Date.parse(at),
      })
      .run()
  const word = () => reviewsWord(db, classroom, DAY, "UTC")

  // Each file on disk, through what Subjects will ask (D8).
  const says = (text: string) => {
    add("a")
    put("a", text)
    return word()
  }
  const tomorrow = row("2027-01-09")

  it.each([
    ["yesterday", file(HEAD, row("2027-01-07"))],
    ["today", file(HEAD, row(DAY))],
    ["a word", file(HEAD, row("明天"))],
    ["an empty cell", file(HEAD, row(""))],
    ["no heading", file(row(DAY))],
    ["a date with slashes", file(HEAD, row("2027/01/09"))],
    ["a date and words", file(HEAD, row("2027-01-09 左右"))],
    ["a long dash", file(HEAD, row("—"))],
    ["no such day", file(HEAD, row("2027-02-30"))],
    ["one due row among others", file(HEAD, row("-"), "", row(DAY), row("-"))],
    ["a last line without an end", `${HEAD}\n${row(DAY)}`],
    ["dashes further down", file(HEAD, row("-"), "|---|---|")],
    ["five cells, a later date", file(HEAD, "x | a | b | 7 | 2027-02-01")],
    ["five cells, a dash", file(HEAD, "x | a | b | 7 | -")],
    ["four cells", file(HEAD, "x | a | b | 7")],
  ])("is due: %s", (_, text) => {
    expect(says(text)).toBe("due")
  })

  it.each([
    ["tomorrow", file(HEAD, tomorrow)],
    ["a dash", file(HEAD, row("-"))],
    ["the heading alone", file(HEAD)],
    ["the heading and empty lines", file(HEAD, "", "   ")],
    ["a line of spaces below a row", file(HEAD, tomorrow, "   ")],
    ["an empty file", ""],
    ["seven cells", file(HEAD, `${tomorrow} | more`)],
  ])("is not due: %s", (_, text) => {
    expect(says(text)).toBe("none")
  })

  const ways: [string, (next: string) => string][] = [
    ["dashes under the heading", (n) => file(HEAD, "|---|---|", row(n))],
    ["dashes with colons", (n) => file(HEAD, " :--- | ---: ", row(n))],
    [
      "Windows line ends and dashes",
      (n) => `${HEAD}\r\n|---|---|\r\n${row(n)}\r\n`,
    ],
    ["Windows line ends", (n) => `${HEAD}\r\n${row(n)}\r\n`],
    ["a byte order mark", (n) => `\uFEFF${file(HEAD, row(n))}`],
    ["spaces round a date", (n) => file(HEAD, row(`  ${n}  `))],
    ["pipes at both ends", (n) => file(`| ${HEAD} |`, `| ${row(n)} |`)],
  ]
  it.each(ways)("reads %s", (_, written) => {
    expect(says(written(DAY))).toBe("due")
    put("a", written("2027-01-09"))
    expect(word()).toBe("none")
  })

  it("turns the day at 04:00", () => {
    add("a")
    put("a", file(HEAD, row(DAY)))
    const at = (time: string) =>
      reviewsWord(db, classroom, learningDay(Date.parse(time), "UTC"), "UTC")
    expect(at("2027-01-08T03:59:00Z")).toBe("none")
    expect(at("2027-01-08T04:00:00Z")).toBe("due")
  })

  it("names the subjects with a row that is due, and leaves the files", () => {
    for (const id of ["due", "later", "none", "gone"]) add(id)
    // A file of that name for Reviews itself counts for nothing.
    put("reviews", file(HEAD, row(DAY)))
    put("due", file(HEAD, row(DAY)))
    put("later", file(HEAD, row("2027-01-09")))
    put("gone", file(HEAD, row(DAY)))
    const path = join(classroom, "subjects/due/reviews.md")
    const before = [readFileSync(path), statSync(path).mtimeMs]
    expect(due()).toEqual(["due", "gone"])
    db.delete(subject).where(eq(subject.id, "gone")).run()
    expect(due()).toEqual(["due"])
    expect([readFileSync(path), statSync(path).mtimeMs]).toEqual(before)
  })

  it("counts a file that is there and cannot be read", () => {
    for (const id of ["link", "folder", "shut"]) add(id)
    writeFileSync(join(folder("link"), "other.md"), file(HEAD))
    symlinkSync("other.md", join(folder("link"), "reviews.md"))
    mkdirSync(join(folder("folder"), "reviews.md"))
    put("shut", file(HEAD))
    chmodSync(join(folder("shut"), "reviews.md"), 0)
    expect(due()).toEqual(["folder", "link", "shut"])
  })

  it("has nothing due without a teacher or a classroom folder", () => {
    add("due")
    put("due", file(HEAD, row(DAY)))
    expect(due()).toEqual(["due"])
    expect(reviewsDue(db, null, DAY)).toEqual([])
    expect(reviewsDue(db, join(classroom, "not-there"), DAY)).toEqual([])
  })

  it("says due or none, and done from a review of this learning day", () => {
    add("a")
    expect(word()).toBe("none")
    put("a", file(HEAD, row(DAY)))
    expect(word()).toBe("due")
    // Began at 03:55: the learning day before.
    began("2027-01-08T03:55:00Z")
    expect(word()).toBe("due")
    began("2027-01-08T04:00:00Z")
    expect(word()).toBe("done")
    // Another is still due, so **Start** still has something to ask about.
    expect(due()).toEqual(["a"])
  })

  it("does not find its chat without the test hooks (D9)", () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "")
    expect(chatOf(db, "reviews")).toBeNull()
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    expect(chatOf(db, "reviews")?.id).toBe("reviews")
    vi.unstubAllEnvs()
  })

  it("holds one review that runs", () => {
    const running = (id: string) =>
      db
        .insert(review)
        .values({ id, lessonId: "reviews", firstEntryId: 1, beganAt: 1 })
        .run()
    running("one")
    expect(() => running("two")).toThrow(/UNIQUE/)
  })

  it("keeps Reviews out of the list and does not delete it", () => {
    add("a")
    expect(listSubjects(db).map((s) => s.id)).toEqual(["a"])
    expect(deleteSubject({ db }, "reviews").status).toBe(409)
    expect(
      db.select().from(lesson).where(eq(lesson.id, "reviews")).all()
    ).toHaveLength(1)
    expect(deleteSubject({ db }, "a").status).toBe(200)
  })
})
