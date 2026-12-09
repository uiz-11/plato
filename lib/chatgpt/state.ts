// The ChatGPT connection state (spec FR-003), derived from the active saved
// registration. Pure, so the shell, the runner and tests share one rule.
//
// No `@/` imports: drizzle-kit loads this file through `lib/db/schema.ts`.

/**
 * What ChatGPT last told Plato about a saved registration. *Ready* means
 * nothing is known to be wrong; plan usage is tracked separately, because a
 * learner can sign in and decline it (spec US1, scenario 2).
 */
export const REGISTRATION_STATES = [
  "ready",
  /** ChatGPT no longer accepts the session: revoked, or a terminal refresh error. */
  "needs_reconnecting",
  /** ChatGPT refused usage for the account, workspace or policy. */
  "not_eligible",
] as const
export type RegistrationState = (typeof REGISTRATION_STATES)[number]

export type ConnectionState =
  | "not_connected"
  | "connected"
  | "plan_usage_off"
  | "needs_reconnecting"
  | "not_eligible"

export interface RegistrationSummary {
  state: RegistrationState
  /** The grant includes `chatgpt.tokens.use.direct`. */
  planUsage: boolean
}

/**
 * *Not connected* without an active registration. *Needs reconnecting* when
 * ChatGPT stopped accepting the session, whose tokens are then cleared.
 * Otherwise *Not connected* without credentials (a restore leaves them
 * behind), then ChatGPT's last word on the registration, then whether it
 * grants plan usage (FR-003).
 */
export function connectionState(
  active: RegistrationSummary | null,
  hasCredentials: boolean
): ConnectionState {
  if (!active) return "not_connected"
  if (active.state === "needs_reconnecting") return "needs_reconnecting"
  if (!hasCredentials) return "not_connected"
  if (active.state !== "ready") return active.state
  return active.planUsage ? "connected" : "plan_usage_off"
}

/** Each state's status word, shown beside its light (FR-003). */
export const CONNECTION_STATE_LABEL: Record<ConnectionState, string> = {
  not_connected: "Not connected",
  connected: "Connected",
  plan_usage_off: "Plan usage off",
  needs_reconnecting: "Needs reconnecting",
  not_eligible: "Not eligible",
}

/**
 * Why ChatGPT cannot build now (v1.2 FR-003): a connection that is not
 * *Connected*, or an observed usage limit. Null when it can.
 */
export type BuildBlock = Exclude<ConnectionState, "connected"> | "usage_limit"

export function buildBlock(
  state: ConnectionState,
  usageLimited: boolean
): BuildBlock | null {
  if (state !== "connected") return state
  return usageLimited ? "usage_limit" : null
}
