// An exercise a correction affects (v1.5 D31, D33): from `affectedAt` on it is
// shown with the correction and never scored. An answer given exactly at
// `affectedAt` counts as after it.

/** The flag as a time in ms, or null for an exercise no correction names. */
export const affectedFrom = (e: { affectedAt?: string }): number | null =>
  e.affectedAt ? Date.parse(e.affectedAt) : null

/** Whether an answer given at `at` (ms) is at or after the correction. */
export const answeredAfterCorrection = (
  e: { affectedAt?: string },
  at: number
): boolean => {
  const from = affectedFrom(e)
  return from !== null && at >= from
}
