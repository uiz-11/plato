import { describe, expect, it } from "vitest"

import { greenCommit } from "./green"

// The deploy drill's CI-check override (tasks T002; plan: Verification).

describe("greenCommit", () => {
  it("takes the named commit as green with PLATO_TEST_HOOKS=1", async () => {
    expect(await greenCommit("abc1234", { PLATO_TEST_HOOKS: "1" })).toEqual({
      ok: true,
      commit: "abc1234",
    })
  })

  it("needs a named commit with the override, as there is no CI to ask", async () => {
    expect(await greenCommit(undefined, { PLATO_TEST_HOOKS: "1" })).toEqual({
      ok: false,
      reason: expect.stringMatching(/name the commit/),
    })
  })

  it("never skips CI without PLATO_TEST_HOOKS=1", async () => {
    for (const env of [{}, { PLATO_TEST_HOOKS: "" }, { PLATO_TEST_HOOKS: "0" }])
      expect(await greenCommit("abc1234", env)).toMatchObject({ ok: false })
  })
})
