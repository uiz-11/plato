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
import { validateCourse } from "./validate"

// The second catalog root (tasks T002; plan, In-app publication): courses the
// app publishes live beside the deployed ones, and ids never collide.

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
    publishBuilt("app-leap-years")
    expect(listCourses().map((c) => [c.id, c.origin])).toEqual([
      ["tides", "deployed"],
      ["app-leap-years", "built"],
    ])
    const course = getCourse("app-leap-years")
    expect(course?.origin).toBe("built")
    expect(course?.dir).toBe(join(built.root, "courses", "app-leap-years"))
    expect(course?.published?.requestId).toBeDefined()
    expect(getRenderedCourse("app-leap-years")).not.toBeNull()
    expect(catalogPublished().map((e) => e.id)).toEqual([
      "tides",
      "app-leap-years",
    ])
  })

  it("keeps a built course folder out until its manifest entry commits", () => {
    built.writeCourse(makeCourse("app-staged"))
    expect(getCourse("app-staged")).toBeNull()
    expect(listCourses().map((c) => c.id)).toEqual(["tides"])
  })

  it("looks up each id in its own root only", () => {
    // A deployed folder with a built id, and a built folder with a deployed id.
    deployed.writeCourse(makeCourse("app-sneaky"))
    deployed.writePublished(["tides", "app-sneaky"])
    built.writeCourse(makeCourse("tides-2"))
    expect(getCourse("app-sneaky")).toBeNull()
    expect(getCourse("tides-2")).toBeNull()
  })

  it("rejects a built manifest entry without the prefix", () => {
    publishBuilt("leap-years")
    expect(() => listCourses()).toThrow(
      '"leap-years" must start with "app-" in the built catalog'
    )
  })

  it("rejects an id published in both roots", () => {
    deployed.writeCourse(makeCourse("app-both"))
    deployed.writePublished(["tides", "app-both"])
    publishBuilt("app-both")
    expect(() => catalogPublished()).toThrow('"app-both" is also a deployed')
  })

  it("sees a new built manifest while the process runs, in production", () => {
    vi.stubEnv("NODE_ENV", "production")
    publishBuilt("app-one")
    expect(listCourses().map((c) => c.id)).toEqual(["tides", "app-one"])
    publishBuilt("app-one", "app-two")
    // Same second and size are possible on fast filesystems; move the mtime.
    const file = join(built.root, "published.json")
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    expect(listCourses().map((c) => c.id)).toEqual([
      "tides",
      "app-one",
      "app-two",
    ])
  })
})

describe("validator catalog rule", () => {
  it("reserves the prefix for built courses", () => {
    deployed.writeCourse(makeCourse("app-tides"))
    const deployedResult = validateCourse("app-tides", { root: deployed.root })
    expect(deployedResult.findings).toContainEqual(
      expect.objectContaining({
        rule: "files",
        message: expect.stringContaining("reserved for courses Plato builds"),
      })
    )
  })

  it("requires the prefix in the built catalog", () => {
    built.writeCourse(makeCourse("tides"))
    const result = validateCourse("tides", {
      root: built.root,
      catalog: "built",
    })
    expect(result.ok).toBe(false)
    expect(result.findings[0].message).toContain('starting with "app-"')
  })

  it("checks a prefixed built course like any other", () => {
    deployed.writeCourse(makeCourse("tides"))
    built.writeCourse(makeCourse("app-tides"))
    const a = validateCourse("tides", { root: deployed.root })
    const b = validateCourse("app-tides", {
      root: built.root,
      catalog: "built",
    })
    const rules = (r: typeof a) => r.findings.map((f) => f.rule).sort()
    expect(rules(b)).toEqual(rules(a))
  })
})
