import { afterEach, describe, expect, it, vi } from "vitest"

import Page from "./page"

// v2 T003, D32: the test page answers not-found unless PLATO_TEST_HOOKS is 1,
// before it reads the request. (e2e/v2-diagrams.spec.ts uses it with 1.)

const { connection } = vi.hoisted(() => ({
  connection: vi.fn(async () => {}),
}))
vi.mock("next/server", () => ({ connection }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND")
  },
}))

afterEach(() => {
  vi.unstubAllEnvs()
  connection.mockClear()
})

const props = (searchParams: Record<string, string> = {}) =>
  ({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(searchParams),
  }) as unknown as PageProps<"/test/diagrams">

describe("/test/diagrams", () => {
  it.each([undefined, "0", "true"])(
    "is not found with PLATO_TEST_HOOKS %s",
    async (value) => {
      vi.stubEnv("PLATO_TEST_HOOKS", value as string)
      const read = vi.fn(() => ({}))
      const p = props()
      Object.defineProperty(p, "searchParams", { get: read })
      await expect(Page(p)).rejects.toThrow("NOT_FOUND")
      expect(read).not.toHaveBeenCalled()
      // Without connection() the build prerenders the page with the build's
      // environment, so the hooks setting at run time would not count.
      expect(connection).toHaveBeenCalled()
    }
  )

  it("shows the diagrams with PLATO_TEST_HOOKS 1", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    const page = await Page(props({ set: "named" }))
    const html = JSON.stringify(page)
    expect(html).toContain("F15")
    expect(html).toContain("Trial 4")
  })
})
