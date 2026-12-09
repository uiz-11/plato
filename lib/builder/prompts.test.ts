import { describe, expect, it } from "vitest"

import * as P from "./prompts"

// The rules of #117 (v1.2 T013): every prompt that writes or rewrites an
// exercise carries both. The text is repeated here, so losing a rule shows.

const RULES = [
  "An exercise's prompt must not state the answer, and no wrong option may contradict the premise of the prompt.",
  "In a spot-the-error exercise the fixes must not reveal which sentence is wrong: do not make them all edit the same sentence.",
]

describe.each([
  "WRITE",
  "FIX",
  "WRITE_LESSON",
  "WRITE_CHECKPOINT",
  "FIX_PART",
] as const)("%s", (name) => {
  it.each(RULES)("says: %s", (rule) => {
    expect(P[name]).toContain(rule)
  })
})
