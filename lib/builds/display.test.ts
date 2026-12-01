import { describe, expect, it } from "vitest"

import type { displayCheck } from "@/scripts/lib/display-check"

import {
  appDisplayCheck,
  displayProblems,
  DisplayCheckUnavailable,
  selfURL,
} from "./display"
import { GRANT_MS, grantedCourseDir, grantPreview } from "./preview"

// The app's display check and its preview grants (tasks T009; spec FR-017;
// plan: In-app publication). The browser itself runs in e2e/builds.spec.ts.

describe("preview grants", () => {
  it("show only the granted course, from the granted root, until they end", () => {
    const grant = grantPreview("/data/builds/b1", "tides-7f3k", 1000)
    expect(grantedCourseDir(grant.token, "tides-7f3k", 1000)).toMatchObject({
      root: "/data/builds/b1",
      dir: "/data/builds/b1/courses/tides-7f3k",
    })
    expect(grantedCourseDir(grant.token, "leap-years", 1000)).toBeNull()
    expect(grantedCourseDir("guess", "tides-7f3k", 1000)).toBeNull()
    expect(grantedCourseDir(undefined, "tides-7f3k", 1000)).toBeNull()
    grant.end()
    expect(grantedCourseDir(grant.token, "tides-7f3k", 1000)).toBeNull()
  })

  it("keep what the preview derives for the life of the check", () => {
    const grant = grantPreview("/r", "c")
    let loads = 0
    const load = () => ++loads
    expect(grantedCourseDir(grant.token, "c")!.memo("k", load)).toBe(1)
    expect(grantedCourseDir(grant.token, "c")!.memo("k", load)).toBe(1)
    grant.end()
    const next = grantPreview("/r", "c")
    expect(grantedCourseDir(next.token, "c")!.memo("k", load)).toBe(2)
    next.end()
  })

  it("expire if never ended", () => {
    const grant = grantPreview("/r", "c", 0)
    expect(grantedCourseDir(grant.token, "c", GRANT_MS - 1)).not.toBeNull()
    expect(grantedCourseDir(grant.token, "c", GRANT_MS)).toBeNull()
  })
})

describe("selfURL", () => {
  it("reaches a server on every interface through the loopback", () => {
    expect(selfURL({})).toBe("http://127.0.0.1:3000")
    expect(selfURL({ HOSTNAME: "0.0.0.0", PORT: "8080" })).toBe(
      "http://127.0.0.1:8080"
    )
    expect(selfURL({ HOSTNAME: "10.0.0.5", PORT: "3000" })).toBe(
      "http://10.0.0.5:3000"
    )
    expect(selfURL({ HOSTNAME: "::1", PORT: "3000" })).toBe("http://[::1]:3000")
  })
})

describe("appDisplayCheck", () => {
  type Call = Parameters<typeof displayCheck>[0]

  it("checks through a grant that ends with the check, one check at a time", async () => {
    const calls: Call[] = []
    let running = 0
    let most = 0
    const check = appDisplayCheck({
      baseURL: "http://127.0.0.1:1",
      check: async (opts) => {
        calls.push(opts)
        running++
        most = Math.max(most, running)
        expect(grantedCourseDir(opts.grant, "c")).not.toBeNull()
        await new Promise((r) => setTimeout(r, 5))
        running--
        return {
          courseId: "c",
          ok: false,
          items: 1,
          failures: [
            {
              viewport: "phone",
              kind: "math",
              item: "l2/brief",
              label: "Lesson 2 brief",
              detail: "too wide",
              screenshot: null,
            },
          ],
        }
      },
    })
    const results = await Promise.all([check("/r1", "c"), check("/r2", "c")])
    expect(most).toBe(1)
    expect(results[0]).toEqual({
      failures: [{ lesson: "l2", message: "phone Lesson 2 brief: too wide" }],
    })
    expect(calls.map((c) => c.outDir)).toEqual([null, null])
    for (const c of calls) expect(grantedCourseDir(c.grant, "c")).toBeNull()
  })

  it("names a browser that cannot start, and goes on after it", async () => {
    let n = 0
    const check = appDisplayCheck({
      check: async () => {
        if (n++ === 0)
          throw new Error("browserType.launch: Executable doesn't exist at /x")
        return { courseId: "c", ok: true, items: 1, failures: [] }
      },
    })
    await expect(check("/r", "c")).rejects.toBeInstanceOf(
      DisplayCheckUnavailable
    )
    await expect(check("/r", "c")).resolves.toEqual({ failures: [] })
  })

  it("does not start once the build stops", async () => {
    const stop = new AbortController()
    stop.abort()
    let called = false
    const check = appDisplayCheck({
      check: async () => {
        called = true
        throw new Error("unreachable")
      },
    })
    await expect(check("/r", "c", stop.signal)).rejects.toThrow()
    expect(called).toBe(false)
  })
})

it("maps page-wide failures to no lesson", () => {
  expect(
    displayProblems({
      failures: [
        {
          viewport: "desktop",
          kind: "external",
          item: null,
          label: "page",
          detail: "the page asked for https://x.test/a.png, outside the app",
          screenshot: null,
        },
      ],
    })
  ).toEqual([
    {
      lesson: null,
      message:
        "desktop page: the page asked for https://x.test/a.png, outside the app",
    },
  ])
})
