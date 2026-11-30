import { rmSync, utimesSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createTestContent, makeCourse, type TestContent } from "@/test/content"

import {
  builtContentRoot,
  catalogPublished,
  clearContentCache,
  getCourse,
  listCourses,
  readBuiltPublished,
} from "./load"
import { getRenderedCourse } from "./render"

// The second catalog root (tasks T002; plan, In-app publication): courses the
// app publishes live beside the deployed ones.

let deployed: TestContent
let built: TestContent
beforeEach(() => {
  deployed = createTestContent()
  built = createTestContent()
  rmSync(join(built.root, "not-built.json"))
  deployed.writeCourse(makeCourse("tides"))
  deployed.writePublished(["tides"])
  vi.stubEnv("PLATO_CONTENT_DIR", deployed.root)
  vi.stubEnv("PLATO_BUILT_DIR", built.root)
  vi.stubEnv("PLATO_TEST_HOOKS", "")
})
afterEach(() => {
  deployed.close()
  built.close()
  clearContentCache()
  vi.unstubAllEnvs()
})

function publishBuilt(...ids: string[]) {
  for (const id of ids) built.writeCourse(makeCourse(id))
  built.writeFile(
    "published.json",
    JSON.stringify({
      courses: ids.map((id) => ({
        id,
        requestId: "5d0c3b8e-7a41-4f2e-9c6d-1e2f3a4b5c6d",
        publishedAt: "2026-11-30T00:00:00Z",
      })),
    })
  )
}

describe("builtContentRoot", () => {
  it("defaults to built/ beside the database", () => {
    expect(builtContentRoot({ PLATO_DB_PATH: "/data/plato.db" })).toBe(
      "/data/built"
    )
    expect(builtContentRoot({})).toBe(join(process.cwd(), "built"))
    expect(builtContentRoot({ PLATO_BUILT_DIR: "/srv/built" })).toBe(
      "/srv/built"
    )
  })
})

describe("catalog", () => {
  it("is the deployed catalog alone while nothing is built", () => {
    rmSync(join(built.root, "published.json"))
    expect(readBuiltPublished()).toEqual([])
    expect(listCourses().map((c) => [c.id, c.origin])).toEqual([
      ["tides", "deployed"],
    ])
  })

  it("lists built courses after deployed ones and opens them by id", () => {
    publishBuilt("leap-years-7f3k")
    expect(listCourses().map((c) => [c.id, c.origin])).toEqual([
      ["tides", "deployed"],
      ["leap-years-7f3k", "built"],
    ])
    const course = getCourse("leap-years-7f3k")
    expect(course?.origin).toBe("built")
    expect(course?.dir).toBe(join(built.root, "courses", "leap-years-7f3k"))
    expect(course?.published?.requestId).toBeDefined()
    expect(getRenderedCourse("leap-years-7f3k")).not.toBeNull()
    expect(catalogPublished().map((e) => e.id)).toEqual([
      "tides",
      "leap-years-7f3k",
    ])
  })

  it("keeps a built course folder out until its manifest entry commits", () => {
    built.writeCourse(makeCourse("staged-1abc"))
    expect(getCourse("staged-1abc")).toBeNull()
    expect(listCourses().map((c) => c.id)).toEqual(["tides"])
  })

  it("logs and leaves out a built entry without a suffix or a folder", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    publishBuilt("leap-years", "gone-1abc", "kept-2abc")
    rmSync(join(built.root, "courses", "gone-1abc"), { recursive: true })
    expect(listCourses().map((c) => c.id)).toEqual(["tides", "kept-2abc"])
    expect(getCourse("gone-1abc")).toBeNull()
    expect(catalogPublished().map((e) => e.id)).toEqual(["tides", "kept-2abc"])
    const messages = warn.mock.calls.map((c) => String(c[0]))
    expect(messages).toEqual([
      'Skipping built course "leap-years": its id has no random suffix.',
      expect.stringContaining('Skipping built course "gone-1abc"'),
    ])
  })

  it("treats a damaged built manifest as empty and keeps deployed courses", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    built.writeFile("published.json", '{ "courses": [')
    expect(listCourses().map((c) => c.id)).toEqual(["tides"])
    expect(getCourse("tides")?.origin).toBe("deployed")
    expect(catalogPublished().map((e) => e.id)).toEqual(["tides"])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain(
      "Skipping every built course"
    )
  })

  it("opens one built course without loading the others", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    publishBuilt("good-1abc", "broken-2abc")
    rmSync(join(built.root, "courses", "broken-2abc"), { recursive: true })
    expect(getCourse("good-1abc")?.origin).toBe("built")
    expect(getCourse("tides")?.origin).toBe("deployed")
    expect(warn).not.toHaveBeenCalled()
  })

  it("keeps the deployed course when both roots publish an id", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    deployed.writeCourse(makeCourse("both-1abc"))
    deployed.writePublished(["tides", "both-1abc"])
    publishBuilt("both-1abc", "only-2abc")
    expect(listCourses().map((c) => [c.id, c.origin])).toEqual([
      ["tides", "deployed"],
      ["both-1abc", "deployed"],
      ["only-2abc", "built"],
    ])
    expect(getCourse("both-1abc")?.origin).toBe("deployed")
    expect(catalogPublished().map((e) => e.id)).toEqual([
      "tides",
      "both-1abc",
      "only-2abc",
    ])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('Skipping built course "both-1abc"')
  })

  it("never lets a draft shadow a built course", () => {
    publishBuilt("leap-years-7f3k")
    deployed.writeCourse(makeCourse("leap-years-7f3k"))
    deployed.writeCourse(makeCourse("draft-only"))
    const opts = { includeDrafts: true }
    expect(listCourses(opts).map((c) => [c.id, c.origin])).toEqual([
      ["tides", "deployed"],
      ["leap-years-7f3k", "built"],
      ["draft-only", "deployed"],
    ])
    expect(getCourse("leap-years-7f3k", opts)?.origin).toBe("built")
    expect(getCourse("draft-only", opts)?.published).toBeNull()
  })

  it("sees a new built manifest while the process runs, in production", () => {
    vi.stubEnv("NODE_ENV", "production")
    publishBuilt("one-1abc")
    expect(listCourses().map((c) => c.id)).toEqual(["tides", "one-1abc"])
    publishBuilt("one-1abc", "two-2abc")
    // Same second and size are possible on fast filesystems; move the mtime.
    const file = join(built.root, "published.json")
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    expect(listCourses().map((c) => c.id)).toEqual([
      "tides",
      "one-1abc",
      "two-2abc",
    ])
  })
})
