import { beforeEach, describe, expect, it, vi } from "vitest"

import SettingsPage from "./page"

// v2 T011, D130 and D51: /settings is a redirect to Preferences, and what
// ChatGPT's return brings (`?chatgpt=`) goes on to Connections with its query.

const redirect = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirect(to)
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock("@/lib/auth/learner", () => ({ requireLearner: vi.fn() }))

const go = async (query: Record<string, string | string[] | undefined>) => {
  redirect.mockClear()
  await expect(
    SettingsPage({ searchParams: Promise.resolve(query) } as never)
  ).rejects.toThrow(/^redirect:/)
  return redirect.mock.calls[0][0] as string
}

beforeEach(() => redirect.mockClear())

describe("/settings", () => {
  it("opens Preferences, the first tab", async () => {
    expect(await go({})).toBe("/settings/preferences")
  })

  it("sends a return from ChatGPT to Connections with its query, for each result", async () => {
    for (const r of [
      "connected",
      "plan_usage_off",
      "kept",
      "declined",
      "different_account",
      "expired",
      "failed",
    ])
      expect(await go({ chatgpt: r })).toBe(
        `/settings/connections?chatgpt=${r}`
      )
  })

  it("keeps any other query where it goes", async () => {
    expect(await go({ x: "1" })).toBe("/settings/preferences?x=1")
  })
})
