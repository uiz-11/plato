import { describe, expect, it } from "vitest"

import {
  afterDelete,
  clearCourseKeys,
  courseLines,
  namesCourse,
  requestBody,
  type CourseDeletion,
} from "./delete-copy"

const course = (over: Partial<CourseDeletion> = {}): CourseDeletion => ({
  requestId: "r1",
  lessons: 4,
  completed: 0,
  answered: false,
  notes: 0,
  concepts: 0,
  building: false,
  ...over,
})

describe("courseLines (v1.4 C2; D50)", () => {
  it("lists C2's lines with their numbers", () => {
    expect(
      courseLines(
        course({ completed: 2, answered: true, notes: 6, concepts: 9 })
      )
    ).toEqual([
      "Its 4 lessons and sources",
      "Your progress: 2 of 4 lessons completed",
      "Your answers and 6 notes",
      "Reviews for its 9 concepts",
    ])
  })

  it("leaves zero lines out: a course with nothing started lists only its lessons", () => {
    expect(courseLines(course())).toEqual(["Its 4 lessons and sources"])
  })

  it("says answers or notes alone, and one in the singular", () => {
    expect(courseLines(course({ answered: true }))).toContain("Your answers")
    expect(courseLines(course({ notes: 1 }))).toContain("Your note")
    expect(courseLines(course({ notes: 3 }))).toContain("Your 3 notes")
    expect(
      courseLines(course({ lessons: 1, answered: true, notes: 1, concepts: 1 }))
    ).toEqual([
      "Its 1 lesson and sources",
      "Your answers and 1 note",
      "Reviews for its 1 concept",
    ])
  })
})

describe("requestBody (C8, C9; D51)", () => {
  const r = { requestId: "r1", text: "How tides work", building: false }
  it("names the build only when the request has one", () => {
    expect(requestBody({ ...r, hasBuild: true })).toBe(
      "The request and its build will be deleted. This can't be undone."
    )
    expect(requestBody({ ...r, hasBuild: false })).toBe(
      "The request will be deleted. This can't be undone."
    )
  })
})

describe("the tab's own keys (D53)", () => {
  it("matches a key whose draft key names the course second, and only that course", () => {
    expect(namesCourse("plato:draft:recall:tides:l1", "tides")).toBe(true)
    expect(namesCourse("plato:draft:review:tides:c1:0", "tides")).toBe(true)
    expect(namesCourse("plato:short-check:short:tides:e1", "tides")).toBe(true)
    expect(namesCourse("plato:draft:recall:tidesx:l1", "tides")).toBe(false)
    expect(namesCourse("plato:draft:recall:x-tides:l1", "tides")).toBe(false)
    expect(namesCourse("plato:other:recall:tides:l1", "tides")).toBe(false)
    expect(namesCourse("plato:draft:tides", "tides")).toBe(false)
  })

  it("removes them from storage and keeps every other key", () => {
    const map = new Map<string, string>([
      ["plato:draft:recall:tides:l1", "a"],
      ["plato:short-check:short:tides:e1", "[0]"],
      ["plato:draft:recall:tidesx:l1", "keep"],
      ["plato:draft:recall:volcanoes:l1", "keep"],
      ["theme", "dark"],
    ])
    const storage = {
      get length() {
        return map.size
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    } satisfies Storage
    clearCourseKeys(storage, "tides")
    expect([...map.keys()]).toEqual([
      "plato:draft:recall:tidesx:l1",
      "plato:draft:recall:volcanoes:l1",
      "theme",
    ])
  })
})

describe("afterDelete (D52)", () => {
  it.each([
    [{ ok: true } as const, "done"],
    [{ ok: false, reason: "unavailable" } as const, "done"],
    [{ ok: false, reason: "failed" } as const, "failed"],
    [{ ok: false, reason: "reserved" } as const, "failed"],
    [{ ok: false, reason: "operator" } as const, "failed"],
    ["threw" as const, "failed"],
  ])("%j → %s", (result, expected) => {
    expect(afterDelete(result)).toBe(expected)
  })
})
