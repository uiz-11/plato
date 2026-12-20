// Learning-engine constants (§7). All tunable numbers live in this file.

/** The learning day starts at 04:00 local time (§7.1, R7). */
export const DAY_START_HOUR = 4

/** `PLATO_TIME_ZONE` when unset (§7.1). */
export const DEFAULT_TIME_ZONE = "UTC"

/** Scheduling (§7.4, D5). */
export const EASE_START = 2.5
export const EASE_MIN = 1.3
export const EASE_MAX = 2.8
export const MAX_INTERVAL_DAYS = 180
