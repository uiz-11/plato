// Why a call to ChatGPT waits, as the connection reports it (moved from the
// old builder's types, plan: What stays of the courses' code).

/** Why work is paused (v1 FR-011). */
export const PAUSE_REASONS = [
  /** Plan or app usage limit. Waits for Continue. */
  "usage_limit",
  /** Disconnected, plan usage off, or access lost. Resumes automatically. */
  "access_lost",
  /** Account or workspace ineligible. Resumes automatically. */
  "not_eligible",
  /** Another account is active. Waits for Continue. */
  "different_account",
  /** Extended outage, or an interrupted step that needs approval to repeat. */
  "interrupted",
  /** The learner paused the build (v1.4 FR-005). Waits for Continue. */
  "learner",
] as const
export type PauseReason = (typeof PAUSE_REASONS)[number]
