import { describe, expect, it } from "vitest"

import { connectionState, type RegistrationSummary } from "./state"

// The connection states (spec FR-003).

const reg = (
  state: RegistrationSummary["state"],
  planUsage = true
): RegistrationSummary => ({ state, planUsage })

describe("connectionState", () => {
  it.each([
    ["no active registration", null, true, "not_connected"],
    ["credentials gone after a restore", reg("ready"), false, "not_connected"],
    ["plan usage granted", reg("ready"), true, "connected"],
    ["plan usage declined", reg("ready", false), true, "plan_usage_off"],
    [
      "ChatGPT stopped accepting the session",
      reg("needs_reconnecting"),
      false,
      "needs_reconnecting",
    ],
    ["ChatGPT refused usage", reg("not_eligible"), true, "not_eligible"],
    [
      "refused, plan usage off",
      reg("not_eligible", false),
      true,
      "not_eligible",
    ],
  ] as const)("%s", (_, active, hasCredentials, expected) => {
    expect(connectionState(active, hasCredentials)).toBe(expected)
  })
})
