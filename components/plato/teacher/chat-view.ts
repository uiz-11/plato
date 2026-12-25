// The chat's page as values: what each state shows (v3 wireframes A and B).

import type { PageState } from "@/lib/tutor/page-state"
import type { ChatState } from "@/lib/teacher/actions"
import type { Words } from "@/lib/words"
import type { When } from "@/lib/words/format"

export type { ChatState }

export interface ChatEntry {
  id: number
  who: "teacher" | "learner"
  kind: string
  at: number
  turnId: string | null
  clientId: string | null
  [field: string]: unknown
}

export type ChatPageState = Omit<PageState<ChatState>, "entries"> & {
  entries: readonly ChatEntry[]
}

/** The day of `at` in `zone`, as `yyyy-mm-dd`. */
export const dateIn = (at: number, zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at)

export const clockIn = (at: number, zone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at)

/** Today, yesterday, or the date: with its year only when not this year (v2.1 FR-008). */
export function dayOf(at: number, now: number, zone: string): When {
  const day = dateIn(at, zone)
  const here = dateIn(now, zone)
  const days = (Date.parse(here) - Date.parse(day)) / 86_400_000
  if (days === 0) return "today"
  if (days === 1) return "yesterday"
  const [year, month, date] = day.split("-").map(Number)
  return year === Number(here.slice(0, 4))
    ? { month, day: date }
    : { year, month, day: date }
}

/** The error line's words (wireframes B and F): the reason, then "Try again". */
export function failureLine(
  w: Words,
  state: Pick<ChatState, "failure" | "resetsAt">,
  now: number,
  zone: string
): string {
  if (state.failure === "signed_out") return w["chat.signedOut"]
  if (state.failure === "could_not_finish") return w["chat.couldntFinish"]
  if (state.failure !== "usage_limit") return w["chat.couldntReply"]
  const at = state.resetsAt
  // A time that has passed says nothing about when to try.
  if (at === null || at <= now) return w["chat.usageReached"]
  if (dateIn(at, zone) === dateIn(now, zone))
    return w["chat.usageResetsAt"](clockIn(at, zone))
  const [, month, day] = dateIn(at, zone).split("-").map(Number)
  return w["chat.usageResetsOn"]({ month, day }, clockIn(at, zone))
}
