// When a lesson ended, as the notes list says it (wireframes B5; v2.1 D26):
// counted by the learning day (v2 T008), made into words by the page.

import { today } from "@/lib/clock"
import { daysBetween } from "@/lib/engine/day"
import type { When } from "@/lib/words/format"

/**
 * Today, yesterday, or the date: with its year only when it is not this
 * year, so a lesson on Dec 31 seen on Jan 1 is yesterday, and one on Dec 30
 * seen on Jan 2 is "Dec 30, 2025".
 */
export function whenOf(endedAt: number, now: number): When {
  const ended = today(endedAt)
  const days = daysBetween(ended, today(now))
  if (days === 0) return "today"
  if (days === 1) return "yesterday"
  const [y, m, d] = ended.split("-").map(Number)
  const thisYear = Number(today(now).slice(0, 4))
  return y === thisYear ? { month: m, day: d } : { year: y, month: m, day: d }
}

/** A note's title as the tutor wrote it, or null when it has none or only blanks. */
export function titleOf(title: string | null): string | null {
  return title !== null && title.trim() !== "" ? title : null
}
