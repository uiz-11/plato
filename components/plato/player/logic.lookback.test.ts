import { describe, expect, it } from "vitest"

import {
  answeredAt,
  backLabel,
  firstScreenOf,
  screensBefore,
  type LookBackScreenMeta,
} from "./logic"

const s = (
  key: string,
  attemptId: string | null,
  lessonId: string | null = null,
  step: LookBackScreenMeta["step"] = null
): LookBackScreenMeta => ({ key, attemptId, lessonId, step })

describe("look-back walking (v1.3 D41, D42, D45)", () => {
  it("leaves out the live screen's own answered item", () => {
    const screens = [s("a", "1"), s("b", "2"), s("c", null)]
    expect(screensBefore(screens, "2").map((x) => x.key)).toEqual(["a", "c"])
    expect(screensBefore(screens, undefined)).toHaveLength(3)
  })

  it("reads the answered attempt of the live position", () => {
    expect(
      answeredAt({
        session: { unit: "reviews", index: 1, answered: "r" },
        lesson: null,
      })
    ).toBe("r")
    expect(
      answeredAt({
        session: { unit: "lesson", lessonId: "l" },
        lesson: { step: "recall", phase: "exercises", index: 0, answered: "x" },
      })
    ).toBe("x")
    expect(
      answeredAt({
        session: { unit: "lesson", lessonId: "l" },
        lesson: { step: "read" },
      })
    ).toBeUndefined()
  })

  it("finds the first screen of a step, none when it has none", () => {
    const screens = [
      s("g", null, "l", "guess"),
      s("r", null, "l", "read"),
      s("e1", "1", "l", "recall"),
      s("e2", "2", "l", "recall"),
    ]
    expect(firstScreenOf(screens, "l", "recall")).toBe(2)
    expect(firstScreenOf(screens.slice(1), "l", "guess")).toBeNull()
    expect(firstScreenOf(screens, "other", "read")).toBeNull()
  })

  it("names where Back to … goes", () => {
    const lesson = (l: object) => ({
      session: { unit: "lesson" as const, lessonId: "l" },
      lesson: l as never,
    })
    expect(
      backLabel({ session: { unit: "reviews", index: 1 }, lesson: null })
    ).toBe("Back to review 2")
    expect(backLabel(lesson({ step: "recall", phase: "write" }))).toBe(
      "Back to Recall"
    )
    expect(
      backLabel(lesson({ step: "recall", phase: "exercises", index: 2 }))
    ).toBe("Back to exercise 3")
    // The lesson-complete screen names itself instead (v1.4 D10).
    expect(backLabel(lesson({ step: "done" }))).toBe("Back")
  })
})
