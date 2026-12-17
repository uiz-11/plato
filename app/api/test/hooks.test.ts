import { afterEach, describe, expect, it, vi } from "vitest"

import { GET as tutorGet, POST as tutorPost } from "./tutor/route"
import { POST as workerPost } from "./worker/route"
import { POST as clockPost, GET as clockGet } from "./clock/route"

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
    for (const [name, call] of calls.slice(3)) {
      const res = (await call()) as Response
      expect(res.status, name).toBe(200)
    }
    clockPost(body({ freeze: null }))
    await clockPost(body({ ms: 0 }))
  })
})
