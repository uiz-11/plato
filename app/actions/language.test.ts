import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { languageHooks, setLanguageHooks } from "@/lib/language-hooks"

// v2.1 D12, D13, D48: the action saves with test hooks off, takes only en and
// zh, and answers as the two hooks say when they are on.

const write = vi.fn()
vi.mock("@/lib/auth/learner", () => ({ requireLearner: async () => {} }))
vi.mock("@/lib/words/saved", () => ({
  writeLanguage: (l: string) => write(l),
}))

import { saveLanguage } from "./language"

beforeEach(() => {
  write.mockClear()
  setLanguageHooks({ reset: true })
})
afterEach(() => vi.unstubAllEnvs())

describe("saveLanguage with test hooks off", () => {
  for (const value of [undefined, "", "0", "true"])
    it(`saves for the learner with PLATO_TEST_HOOKS ${JSON.stringify(value)}`, async () => {
      vi.stubEnv("PLATO_TEST_HOOKS", value as unknown as string)
      expect(await saveLanguage("zh")).toEqual({ ok: true })
      expect(await saveLanguage("en")).toEqual({ ok: true })
      expect(write.mock.calls).toEqual([["zh"], ["en"]])
      expect(languageHooks().received).toEqual([])
    })

  it("ignores a fail hook left on", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", undefined as unknown as string)
    setLanguageHooks({ fail: true })
    expect(await saveLanguage("zh")).toEqual({ ok: true })
  })
})

describe("saveLanguage with test hooks on", () => {
  beforeEach(() => vi.stubEnv("PLATO_TEST_HOOKS", "1"))

  it("writes en and zh", async () => {
    expect(await saveLanguage("zh")).toEqual({ ok: true })
    expect(await saveLanguage("en")).toEqual({ ok: true })
    expect(write.mock.calls).toEqual([["zh"], ["en"]])
  })

  it("refuses any other value", async () => {
    for (const v of ["fr", "", null, undefined, 1, "ZH"])
      await expect(saveLanguage(v)).rejects.toThrow()
    expect(write).not.toHaveBeenCalled()
  })

  it("fails, writing nothing, while the fail hook is on", async () => {
    setLanguageHooks({ fail: true })
    expect(await saveLanguage("zh")).toEqual({ ok: false })
    expect(write).not.toHaveBeenCalled()
    setLanguageHooks({ fail: false })
    expect(await saveLanguage("zh")).toEqual({ ok: true })
  })

  it("waits for release while held, and records each value", async () => {
    setLanguageHooks({ hold: true })
    let done = false
    const p = saveLanguage("zh").then((r) => {
      done = true
      return r
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(done).toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(languageHooks()).toMatchObject({ waiting: 1, received: ["zh"] })
    setLanguageHooks({ release: true })
    expect(await p).toEqual({ ok: true })
    expect(write).toHaveBeenCalledWith("zh")
  })
})
