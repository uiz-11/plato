import { afterEach, describe, expect, it, vi } from "vitest"

import { GET as tutorGet, POST as tutorPost } from "./tutor/route"
import { POST as workerPost } from "./worker/route"
import { POST as clockPost, GET as clockGet } from "./clock/route"
import TestFit from "@/app/test/fit/page"
import { GET as languageGet, POST as languagePost } from "./language/route"
import { GET as deleteGet, POST as deletePost } from "./delete/route"

// v2 D11: each test hook answers the not-found page unless PLATO_TEST_HOOKS is
// 1, before it reads the request or touches anything. (e2e/v2-turn.spec.ts
// does the same on a built server.)

vi.mock("@/lib/db/client", () => ({
  getDb: () => {
    throw new Error("A hook touched the database")
  },
}))

afterEach(() => vi.unstubAllEnvs())

const body = (b: unknown) =>
  new Request("http://x/api/test", { method: "POST", body: JSON.stringify(b) })

const calls: [string, () => unknown][] = [
  ["tutor GET", () => tutorGet()],
  ["tutor POST", () => tutorPost(body({ reset: true }))],
  ["worker POST", () => workerPost()],
  ["clock GET", () => clockGet()],
  ["clock POST ms", () => clockPost(body({ ms: 5 }))],
  ["clock POST freeze", () => clockPost(body({ freeze: 5 }))],
  // v2.1 D13: the two language hooks, held in one route.
  ["language GET", () => languageGet()],
  ["language POST fail", () => languagePost(body({ fail: true }))],
  ["language POST hold", () => languagePost(body({ hold: true }))],
  // v2.1 T003: the page the fit sweeps draw into.
  ["fit sweep page", () => TestFit()],
  // v2.3 D13: the delete's transaction made to fail once.
  ["delete GET", () => deleteGet()],
  ["delete POST failOnce", () => deletePost(body({ failOnce: true }))],
]

describe("hooks that are off", () => {
  for (const value of [undefined, "", "0", "true"])
    for (const [name, call] of calls)
      it(`${name} is not found with PLATO_TEST_HOOKS ${JSON.stringify(value)}`, async () => {
        if (value !== undefined) vi.stubEnv("PLATO_TEST_HOOKS", value)
        else vi.stubEnv("PLATO_TEST_HOOKS", undefined as unknown as string)
        await expect(Promise.resolve().then(call)).rejects.toMatchObject({
          digest: expect.stringContaining("404"),
        })
      })
})

describe("hooks that are on", () => {
  it("each one goes on to do its work", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    for (const [name, call] of calls.slice(0, 3))
      await expect(Promise.resolve().then(call), name).rejects.toThrow(
        "A hook touched the database"
      )
    for (const [name, call] of calls.slice(3, 6)) {
      const res = (await call()) as Response
      expect(res.status, name).toBe(200)
    }
    clockPost(body({ freeze: null }))
    await clockPost(body({ ms: 0 }))
  })

  it("the language hooks switch fail and hold, and reset", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    const json = async (r: Response) => (await r.json()) as unknown
    expect(await json(await languagePost(body({ fail: true })))).toMatchObject({
      fail: true,
      hold: false,
    })
    expect(await json(await languagePost(body({ hold: true })))).toMatchObject({
      fail: true,
      hold: true,
    })
    expect((await languagePost(body({ fail: "yes" }))).status).toBe(400)
    expect((await languagePost(body({ nope: true }))).status).toBe(400)
    expect(await json(await languagePost(body({ reset: true })))).toEqual({
      fail: false,
      hold: false,
      waiting: 0,
      received: [],
    })
    expect(await json(await languageGet())).toMatchObject({ fail: false })
  })
})

describe("the delete hook (v2.3 D13)", () => {
  it("sets failOnce, refuses other keys, and resets", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    const json = async (r: Response) => (await r.json()) as unknown
    expect(await json(await deletePost(body({ failOnce: true })))).toEqual({
      failOnce: true,
    })
    expect((await deletePost(body({ failOnce: "yes" }))).status).toBe(400)
    expect((await deletePost(body({ nope: true }))).status).toBe(400)
    expect(await json(await deletePost(body({ reset: true })))).toEqual({
      failOnce: false,
    })
  })
})
