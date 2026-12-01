import type { AuthorizationResult } from "./connection"

/** The `?chatgpt=` results Settings explains. */
export const CALLBACK_RESULTS = [
  "connected",
  "plan_usage_off",
  /** Signed in without plan usage while another account stayed active. */
  "kept",
  "declined",
  "different_account",
  "expired",
  "failed",
] as const
export type CallbackResult = (typeof CALLBACK_RESULTS)[number]

export function callbackResult(r: AuthorizationResult): CallbackResult {
  switch (r.outcome) {
    case "connected":
      return "connected"
    case "plan_usage_off":
      return r.activated ? "plan_usage_off" : "kept"
    case "declined":
      return "declined"
    case "invalid_state":
      return "expired"
    case "failed":
      if (r.reason === "different_account") return "different_account"
      if (r.reason === "code_expired") return "expired"
      return "failed"
  }
}
