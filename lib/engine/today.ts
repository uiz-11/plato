// Today (§7.8, spec F8, WF-A1, WF-A2): the session line, the card and the
// rows below it. Everything here is derived on read.

import { oneLineReason } from "@/lib/builds/present"
import { isActiveBuildState, type ActiveBuildState } from "@/lib/builder/types"
import type { BuildBlock } from "@/lib/chatgpt/state"
import type { NotBuiltEntry, PublishedEntry } from "@/lib/content/schema"

import { addDays, daysBetween, isBackAfterBreak } from "./day"
import {
  checkpointNumber,
  completedCount,
  COURSE_MISSING,
  courseStatus,
  firstOpenCheckpoint,
  nextTarget,
  requestStatus,
  targetStatus,
  type PartBuild,
  type PartStatus,
  type RequestBuild,
  type RequestRef,
  type RequestStatusInfo,
  type Target,
} from "./status"
import {
  assembleSession,
  reviewCount,
  sessionTarget,
  type CourseCandidate,
} from "./session"
import { EST } from "./constants"
import {
  completedLabel,
  plural,
  sessionLine,
  targetLabel,
  unbuiltLine,
  waitsForConnection,
} from "./labels"
import type { ScheduleRow } from "./schedule"
import type { Day, SessionMinutes } from "./types"

/** What Today offers to do (WF-A2). */
export type TodayAction =
  | "start-session" // with the length menu
  | "reviews-only"
  | "full-lesson"
  | "start-reviews"
  | "start-lesson-1"
  | "request-course"
  /** An unbuilt next activity's build page (v1.2 D31). */
  | "view-build"
  /** ChatGPT cannot build it: fix the connection in Settings (FR-003). */
  | "open-settings"
  | "open-course"

/**
 * The next activity when it is not built (v1.2 FR-011, D31): its build
 * status, and why ChatGPT cannot build it when it cannot (FR-003).
 */
export interface UnbuiltNext {
  courseId: string
  courseTitle: string
  /** "Lesson 3", "Checkpoint 1". */
  target: string
  status: Exclude<PartStatus, { status: "built" }>
  block: BuildBlock | null
  /** "Lesson 3 is building", "Lesson 3 is waiting for ChatGPT". */
  line: string
  /** What happens next: the reason it wasn't built, or how it gets built. */
  detail: string
  /** **Try again**, for a part that wasn't built while ChatGPT can build. */
  retry: { kind: "lesson" | "checkpoint"; id: string } | null
}

export type TodayCard =
  | { kind: "welcome-back"; text: string; actions: TodayAction[] }
  | {
      kind: "session"
      line: string
      text: string
      /** "Reviews only · ~{n} min" (spec F8), when that action is offered. */
      reviewsOnlyMinutes: number
      actions: TodayAction[]
      /** The reviews come before a next activity that is not built (D31). */
      unbuilt?: UnbuiltNext
    }
  | { kind: "unbuilt"; next: UnbuiltNext; text: string; actions: TodayAction[] }
  | { kind: "next"; target: string; text: string; actions: TodayAction[] }
  | { kind: "reviews-due"; count: number; text: string; actions: TodayAction[] }
  | {
      kind: "ready"
      courseId: string
      title: string
      meta: string
      text: string
      actions: TodayAction[]
    }
  | { kind: "first-run"; text: string; actions: TodayAction[] }
  | { kind: "caught-up"; text: string; actions: TodayAction[] }

/** A published course with what Today shows about it. */
export interface TodayCourse extends CourseCandidate {
  publishedAt: string
  /** "~40 min", from `formatCourseLength` (§5.2). */
  length: string
}

export interface TodayInput {
  today: Day
  /** The remembered session length (`settings.session_minutes`). */
  minutes: SessionMinutes
  latestShownUpDay: Day | null
  reviewsAnsweredToday: number
  schedules: readonly ScheduleRow[]
  /** Published courses only. */
  courses: readonly TodayCourse[]
  requests: ReadonlyArray<RequestRef & { text: string; createdAt: number }>
  /** Both catalog roots' manifest entries (`catalogPublished`). */
  published: readonly Pick<PublishedEntry, "requestId">[]
  notBuilt: readonly Pick<NotBuiltEntry, "requestId" | "reason" | "decidedAt">[]
  /** App builds, for the requests' build statuses (spec FR-009). */
  builds?: readonly RequestBuild[]
  /** Lesson and checkpoint builds, for an unbuilt next activity (D31). */
  parts?: readonly PartBuild[]
  /** Why ChatGPT cannot build now, or null (FR-003). */
  buildBlock?: BuildBlock | null
}

/** A request not yet published, as Today and the Library list it. */
export type RequestRow = {
  id: string
  text: string
  /**
   * The in-app build whose page the row opens: the active build, or the one
   * that gave the *Not built* reason (WF-C1).
   */
  buildId?: string
} & (
  | { status: "not_started"; reservedByOperator: boolean }
  | { status: "building"; build: ActiveBuildState }
  | { status: "not_built"; reason: string }
)

/** Lessons completed out of the total, for a course's progress bar. */
export interface RowProgress {
  completed: number
  total: number
}

export interface TodayView {
  card: TodayCard
  /** *In progress* rows, most recently used first. */
  inProgress: Array<{
    courseId: string
    title: string
    meta: string
    progress: RowProgress
  }>
  /** *Ready* rows, newest published first. */
  ready: Array<{ courseId: string; title: string; meta: string }>
  /** Requests with a *Queued*, *Building* or *Paused* build, in queue order. */
  builds: RequestRow[]
  /** *Not started* and *Not built* requests, newest first. */
  requested: RequestRow[]
}

/** "{n} lessons · {length}" (WF-A1, WF-H1). */
export const readyMeta = (c: TodayCourse) =>
  `${plural(completedCount(c).total, "lesson")} · ${c.length}`

/** The build a request row opens, if an in-app build explains its status. */
function rowBuild(
  requestId: string,
  s: RequestStatusInfo,
  builds: readonly RequestBuild[],
  notBuilt: readonly Pick<NotBuiltEntry, "requestId" | "decidedAt">[]
): string | undefined {
  const own = builds.filter((b) => b.requestId === requestId)
  // An operator build has no build page to open.
  const page = (b: RequestBuild | undefined) =>
    b && b.origin !== "operator" ? b.id : undefined
  if (s.status === "building")
    return page(own.find((b) => isActiveBuildState(b.state)))
  if (s.status !== "not_built") return undefined
  // The latest build whose outcome is the reason shown, of either origin:
  // a later operator outcome is not the app build's to open.
  const latest = own
    .filter(
      (b) =>
        (b.state === "not_built" && b.notBuiltReason === s.reason) ||
        (b.state === "done" && s.reason === COURSE_MISSING)
    )
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0]
  if (!latest) return undefined
  // A later `not-built.json` entry gave the reason, even with the same words
  // (`requestStatus`: a build wins a tie).
  const at = latest.finishedAt ?? 0
  const later = notBuilt.some(
    (n) => n.requestId === requestId && Date.parse(n.decidedAt) > at
  )
  return later ? undefined : page(latest)
}

export function todayView(input: TodayInput): TodayView {
  return {
    card: todayCard(input),
    ...todayRows(input),
  }
}

/** The card (§7.8): the first matching row of the table wins. */
export function todayCard(input: TodayInput): TodayCard {
  const a = assembleSession({
    kind: "standard",
    minutes: input.minutes,
    today: input.today,
    schedules: input.schedules,
    reviewsAnsweredToday: input.reviewsAnsweredToday,
    courses: input.courses,
    builds: input.parts,
  })
  const course = a.courseId
    ? (input.courses.find((c) => c.course.id === a.courseId) ?? null)
    : null
  const target: Target | null = a.target
  const reviewFits = a.due > 0 && a.capLeft > 0
  const fullLesson =
    course !== null && sessionTarget("full_lesson", course) !== null
  const unbuilt =
    course && a.unbuilt
      ? unbuiltNext(course, a.unbuilt.target, a.unbuilt.status, input)
      : null

  // 1. Back after a break, with something to do.
  if (
    isBackAfterBreak(input.latestShownUpDay, input.today) &&
    (a.due > 0 || target !== null)
  ) {
    return {
      kind: "welcome-back",
      text: "Welcome back. Overdue reviews are spread over the next few days.",
      actions: ["start-session"],
    }
  }

  if (course && target) {
    const t = targetLabel(course, target)
    // 2. A target, and the session holds reviews.
    if (a.reviews.length > 0) {
      const line = sessionLine(a.reviews.length, t)
      const reviewsOnly = reviewCount({
        kind: "reviews_only",
        minutes: input.minutes,
        hasTarget: true,
        due: a.due,
        capLeft: a.capLeft,
      })
      return {
        kind: "session",
        line,
        text: `Your session: ${line}`,
        reviewsOnlyMinutes: Math.max(
          1,
          Math.round((reviewsOnly * EST.review) / 60)
        ),
        actions: [
          "start-session",
          ...(reviewFits ? (["reviews-only"] as const) : []),
          ...(fullLesson ? (["full-lesson"] as const) : []),
        ],
      }
    }
    // 3. A target, and no reviews fit.
    const reviewedToday = input.reviewsAnsweredToday > 0 || a.capLeft === 0
    return {
      kind: "next",
      target: t,
      text: reviewedToday
        ? `Reviews done for today. Next: ${t}.`
        : `Next: ${t}.`,
      actions: [
        "start-session",
        ...(fullLesson ? (["full-lesson"] as const) : []),
      ],
    }
  }

  // Ready courses, newest first, and the newest one that can start now.
  const readyCourses = newestFirst(
    input.courses.filter((c) => courseStatus(c) === "ready")
  )
  const startable = readyCourses.find((c) => nextTarget(c)?.built !== false)

  // 3b. The next activity is not built: the reviews first, with the
  // connection action when ChatGPT cannot build it (FR-003); else a Ready
  // course that can start; else its status (v1.2 D31).
  if (unbuilt) {
    if (a.reviews.length > 0) {
      const line = sessionLine(a.reviews.length, null)
      return {
        kind: "session",
        line,
        text: `Your session: ${line}. ${unbuilt.line}.`,
        reviewsOnlyMinutes: 0,
        actions: [
          "start-session",
          ...(unbuilt.block && unbuilt.block !== "usage_limit"
            ? (["open-settings"] as const)
            : []),
        ],
        unbuilt,
      }
    }
    if (startable) return readyCard(startable)
    return unbuiltCard(unbuilt)
  }

  // 4. No target; reviews due and the cap not reached.
  if (reviewFits) {
    const count = Math.min(a.due, a.capLeft)
    return {
      kind: "reviews-due",
      count,
      text: `${plural(count, "review")} due`,
      actions: ["start-reviews"],
    }
  }

  // 5. A Ready course: the most recently published one that can start, else
  // the newest one's first lesson, which is not built yet (v1.2 D31).
  if (startable) return readyCard(startable)
  const ready = readyCourses[0]
  if (ready) {
    const first = nextTarget(ready)!
    return unbuiltCard(
      unbuiltNext(
        ready,
        first,
        targetStatus(ready, first, input.parts ?? []),
        input
      )
    )
  }

  // 6. Nothing published.
  if (input.courses.length === 0) {
    return {
      kind: "first-run",
      text: "What do you want to learn?",
      actions: ["request-course"],
    }
  }

  // 7. All caught up.
  const next = nextReviewsIn(input, a.due > 0 && a.capLeft === 0)
  return {
    kind: "caught-up",
    text:
      next === null
        ? "All caught up."
        : `All caught up. Next reviews ${next === 1 ? "tomorrow" : `in ${next} days`}.`,
    actions: ["request-course"],
  }
}

function unbuiltNext(
  course: TodayCourse,
  target: Target,
  status: PartStatus,
  input: Pick<TodayInput, "buildBlock">
): UnbuiltNext {
  if (status.status === "built") throw new Error("The target is built")
  const name = targetLabel(course, target)
  // Only a part waiting to start waits for the connection (FR-003).
  const block = waitsForConnection(status.status)
    ? (input.buildBlock ?? null)
    : null
  return {
    courseId: course.course.id,
    courseTitle: course.course.title,
    target: name,
    status,
    block,
    line: block
      ? `${name} is waiting for ChatGPT`
      : unbuiltLine(name, status.status),
    detail: block
      ? `${name} can't be built until then. Built lessons still work.`
      : status.status === "not_built"
        ? oneLineReason(status.reason)
        : status.status === "planned"
          ? // Nothing is queued, so it will not show up on its own.
            "Build it from the course's Syllabus."
          : "It'll show up here when it's ready.",
    retry:
      status.status === "not_built" && !input.buildBlock
        ? target.kind === "lesson"
          ? { kind: "lesson", id: target.lessonId }
          : { kind: "checkpoint", id: target.moduleId }
        : null,
  }
}

function readyCard(ready: TodayCourse): TodayCard {
  return {
    kind: "ready",
    courseId: ready.course.id,
    title: ready.course.title,
    meta: readyMeta(ready),
    text: `${ready.course.title} is ready`,
    actions: ["start-lesson-1"],
  }
}

/** The card for an unbuilt next activity with no reviews before it (D31). */
function unbuiltCard(next: UnbuiltNext): TodayCard {
  const build = "buildId" in next.status ? next.status.buildId : null
  return {
    kind: "unbuilt",
    next,
    text: next.line,
    actions: [
      ...(next.block
        ? next.block === "usage_limit"
          ? []
          : (["open-settings"] as const)
        : build
          ? (["view-build"] as const)
          : []),
      "open-course",
    ],
  }
}

/**
 * Days until the next reviews: 1 when the cap is reached with reviews still
 * due, otherwise until the earliest due day after today. Null when nothing is
 * scheduled.
 */
function nextReviewsIn(input: TodayInput, capped: boolean): number | null {
  if (capped) return 1
  if (input.schedules.length === 0) return null
  const tomorrow = addDays(input.today, 1)
  const earliest = input.schedules
    .map((r) => (r.dueDay < tomorrow ? tomorrow : r.dueDay))
    .reduce((a, b) => (a < b ? a : b))
  return daysBetween(input.today, earliest)
}

const newestFirst = (cs: readonly TodayCourse[]) =>
  [...cs].sort((a, b) =>
    a.publishedAt < b.publishedAt ? 1 : a.publishedAt > b.publishedAt ? -1 : 0
  )

/** The rows below the card (§7.8). */
export function todayRows(
  input: Pick<
    TodayInput,
    "courses" | "requests" | "published" | "notBuilt" | "builds"
  >
): Omit<TodayView, "card"> {
  const inProgress = input.courses
    .filter((c) => courseStatus(c) === "in_progress")
    .sort((a, b) => (b.lastUsedAt ?? -Infinity) - (a.lastUsedAt ?? -Infinity))
    .map((c) => {
      const { completed, total } = completedCount(c)
      const open = firstOpenCheckpoint(c)
      const cpOpen = open
        ? ` · Checkpoint ${checkpointNumber(c.course, open.id)} open`
        : ""
      return {
        courseId: c.course.id,
        title: c.course.title,
        meta: `${completedLabel(completed, total)}${cpOpen}`,
        progress: { completed, total },
      }
    })
  const ready = newestFirst(
    input.courses.filter((c) => courseStatus(c) === "ready")
  ).map((c) => ({
    courseId: c.course.id,
    title: c.course.title,
    meta: readyMeta(c),
  }))
  const builds = input.builds ?? []
  const rows = [...input.requests]
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((r): RequestRow[] => {
      const s = requestStatus(r, input.published, input.notBuilt, builds)
      if (s.status === "published") return []
      return [
        {
          id: r.id,
          text: r.text,
          buildId: rowBuild(r.id, s, builds, input.notBuilt),
          ...s,
        },
      ]
    })
  // Active builds in queue order: by submission (`seq`), as the runner takes
  // them, so the running or paused build is first (FR-008).
  // A row with no in-app build (an operator build) is not in the queue: it
  // goes after the in-app ones.
  const seq = new Map(
    builds.flatMap((b) => (b.id ? [[b.id, b.seq ?? 0] as const] : []))
  )
  const order = (r: RequestRow): number =>
    (r.buildId === undefined ? undefined : seq.get(r.buildId)) ??
    Number.POSITIVE_INFINITY
  const building = rows
    .filter((r) => r.status === "building")
    .sort((a, b) => {
      const d = order(a) - order(b)
      return Number.isNaN(d) ? 0 : d
    })
  const requested = rows.filter((r) => r.status !== "building")
  return { inProgress, ready, builds: building, requested }
}
