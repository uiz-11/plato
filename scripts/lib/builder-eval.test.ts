import { describe, expect, it } from "vitest"

import { runFixtureBuild, runScenario, SCENARIOS } from "./builder-eval"

// The builder's fixture evaluation (tasks T006; spec FR-017–FR-019).

describe("builder evaluation", () => {
  for (const s of SCENARIOS)
    it(
      s.name,
      async () => {
        const r = await runScenario(s)
        expect(r.failures).toEqual([])
      },
      60_000
    )

  it("a scoped fix rechecks fewer exercises than the course has", async () => {
    const r = await runFixtureBuild("how-encryption-works", {
      solveWrongOnce: "e-one-way-recall",
    })
    try {
      const solves = (attempt: number) =>
        r.steps.filter(
          (s) =>
            s.stage === "check" &&
            s.attempt === attempt &&
            s.name === "blind-solve an exercise"
        ).length
      expect(solves(2)).toBeGreaterThan(0)
      expect(solves(2)).toBeLessThan(solves(1))
    } finally {
      r.close()
    }
  }, 60_000)
})
