import "server-only"

import { requireLearner } from "@/lib/auth/learner"
import { today } from "@/lib/clock"
import { catalogPublished, readNotBuilt } from "@/lib/content/load"
import { getDb } from "@/lib/db/client"
import { todayView, type TodayView } from "@/lib/engine/today"
import type { SessionMinutes } from "@/lib/engine/types"

import { readBuildBlock } from "./chatgpt"
import {
  isPartial,
  loadAssemblyState,
  readRequestBuilds,
  readRequests,
  readSettings,
  shownUp,
} from "./load"

/** Today (WF-A1, WF-A2): the card, the rows below it and the counter. */
export interface TodayPageView extends TodayView {
  /** "{n} days you've shown up" (WF-A1.4). */
  shownUpDays: number
  /** The remembered session length, checked in the length menu. */
  minutes: SessionMinutes
}

export async function getTodayView(): Promise<TodayPageView> {
  await requireLearner()
  const db = getDb()
  const day = today()
  const { minutes, shown, state, requests, builds } = db.transaction(
    (tx) => ({
      minutes: readSettings(tx).sessionMinutes,
      shown: shownUp(tx),
      state: loadAssemblyState(tx, day, { publishedOnly: true }),
      requests: readRequests(tx),
      builds: readRequestBuilds(tx),
    }),
    // Read-only: it need not wait for a writer (D25).
    { behavior: "deferred" }
  )
  const view = todayView({
    today: day,
    minutes,
    latestShownUpDay: shown.latest,
    reviewsAnsweredToday: state.reviewsAnsweredToday,
    schedules: state.schedules,
    courses: state.courses,
    requests,
    published: catalogPublished(),
    notBuilt: readNotBuilt(),
    builds,
    parts: builds,
    // Only a partial course can wait for ChatGPT (v1.2 FR-003).
    buildBlock: state.courses.some(isPartial) ? readBuildBlock() : null,
  })
  return { ...view, shownUpDays: shown.days, minutes }
}
