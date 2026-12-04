import { describe, expect, it } from "vitest"

import { greenCommit } from "./green"

// The deploy drill's CI-check override (tasks T002; plan: Verification).

const hooks = { PLATO_TEST_HOOKS: "1" }

describe("greenCommit", () => {
  it("takes the named commit as green with PLATO_TEST_HOOKS=1", async () => {
    expect(await greenCommit("abc1234", { env: hooks })).toEqual({
      ok: true,
      commit: "abc1234",
      override: true,
    })
  })

  it("needs a named commit with the override, as there is no CI to ask", async () => {
    expect(await greenCommit(undefined, { env: hooks })).toEqual({
      ok: false,
      reason: expect.stringMatching(/name the commit/),
    })
  })

  it("keeps the override to local runs, never a deploy with --host", async () => {
    expect(
      await greenCommit("abc1234", { host: "me@home", env: hooks })
    ).toEqual({
      ok: false,
      reason: expect.stringMatching(/Unset it to deploy with --host/),
    })
  })

  it("never skips CI without PLATO_TEST_HOOKS=1", async () => {
    for (const env of [{}, { PLATO_TEST_HOOKS: "" }, { PLATO_TEST_HOOKS: "0" }])
      expect(await greenCommit("abc1234", { env })).toMatchObject({
        ok: false,
      })
  })
})
