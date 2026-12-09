// How the build page words a build (spec FR-015; WF-D1–D4). Pure, so the
// rules are tested without a browser.

import { STAGE_LABELS } from "@/lib/builder/machine"
import {
  MAX_GATE_ATTEMPTS,
  type BuildStage,
  type StageStatus,
} from "@/lib/builder/types"
import { plural } from "@/lib/engine/labels"

import type { ActivityView, BuildDetail, BuildSummary, StageView } from "./view"

export { STAGE_LABELS }

/** "<1 min", "38 min", "1 hr 4 min". */
export function formatDuration(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000)
  if (min < 1) return "<1 min"
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} hr ${m} min` : `${h} hr`
}

/** "20 sec ago", "3 min ago", for the time since progress. */
export function formatAgo(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000)
  if (s < 60) return `${s} sec ago`
  return `${formatDuration(ms)} ago`
}

/** "1st", "2nd", "3rd", "11th", "21st", "112th". */
const ordinal = (n: number) => {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  const suffix = ["th", "st", "nd", "rd"][n % 10] ?? "th"
  return `${n}${suffix}`
}

/** The line under the title: what the build is doing and for how long. */
export function statusLine(b: BuildSummary, at: number): string {
  const since = b.startedAt ?? b.createdAt
  switch (b.state) {
    case "queued":
      return b.queuePosition && b.queuePosition > 1
        ? `Queued · ${ordinal(b.queuePosition)} in line`
        : "Queued · starting next"
    case "building":
      return `Building for ${formatDuration(at - since)}`
    case "paused":
      return b.startedAt === null
        ? "Paused before it started"
        : `Paused after ${formatDuration((b.progressAt ?? at) - since)}`
    case "done":
      return `Built in ${formatDuration((b.finishedAt ?? at) - since)}`
    case "not_built":
      return "Not built"
    case "cancelled":
      return "Cancelled"
  }
}

export const STAGE_STATUS_LABEL: Record<StageStatus, string> = {
  waiting: "Waiting",
  running: "Running",
  fixing: "Fixing",
  paused: "Paused",
  passed: "Passed",
  failed: "Failed",
}

/** "Fixing · try 2 of 3", read as "Write, Fixing, try 2 of 3" (WF-G). */
export function stageStatusText(s: StageView): string {
  const word = STAGE_STATUS_LABEL[s.status]
  if (s.attempts > 1 && s.status !== "passed" && s.status !== "waiting")
    return `${word} · try ${Math.min(s.attempts, MAX_GATE_ATTEMPTS)} of ${MAX_GATE_ATTEMPTS}`
  return word
}

export interface StageSummary {
  /** One line: "3 questions", "12 lessons", "14 sources". */
  summary: string
  /** What › opens: the questions, lessons or sources. */
  items: string[]
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []

/** A passed stage's result, in a line and a list (FR-015). */
export function stageSummary(
  stage: BuildStage,
  result: unknown
): StageSummary | null {
  if (!result || typeof result !== "object") return null
  const r = result as Record<string, unknown>
  switch (stage) {
    case "key_questions": {
      const q = strings(r.questions)
      return { summary: plural(q.length, "question"), items: q }
    }
    case "scope": {
      const l = strings(r.lessons)
      return { summary: plural(l.length, "lesson"), items: l }
    }
    case "research": {
      const sources = Array.isArray(r.sources) ? r.sources : []
      const items = sources.flatMap((s) => {
        if (!s || typeof s !== "object") return []
        const { title, publisher } = s as Record<string, unknown>
        if (typeof title !== "string") return []
        return [
          typeof publisher === "string" ? `${title} — ${publisher}` : title,
        ]
      })
      return { summary: plural(items.length, "source"), items }
    }
    case "write":
      return { summary: "Draft passed validation", items: [] }
    case "check": {
      const claims = typeof r.claims === "number" ? r.claims : 0
      const ex = typeof r.exercises === "number" ? r.exercises : 0
      return {
        summary: `${plural(claims, "claim")} and ${plural(ex, "exercise")} checked`,
        items: [],
      }
    }
    case "publish":
      return { summary: "Published", items: [] }
  }
}

/** Activity entries grouped by stage. Entries with no stage join the stage
 * the build was on when they were written: the last stage seen before them,
 * or Key questions. */
export function activityByStage(
  activity: readonly ActivityView[]
): Map<BuildStage, ActivityView[]> {
  const groups = new Map<BuildStage, ActivityView[]>()
  let stage: BuildStage = "key_questions"
  for (const a of activity) {
    if (a.stage) stage = a.stage
    const list = groups.get(stage) ?? []
    list.push(a)
    groups.set(stage, list)
  }
  return groups
}

/** The latest entry, for "current activity" (FR-015). */
export function currentActivity(d: BuildDetail): ActivityView | null {
  return d.activity.at(-1) ?? null
}

/**
 * What a screen reader hears when the build changes (WF-G): its status and
 * the current stage's, never each log line.
 */
export function announcement(d: BuildDetail): string {
  const stage = d.stages.find((s) => s.stage === d.stage)
  const label = STAGE_LABELS[d.stage]
  switch (d.state) {
    case "queued":
      return "Build queued"
    case "building":
      return stage ? `${label}, ${stageStatusText(stage)}` : `Building ${label}`
    case "paused":
      return `Build paused at ${label}`
    case "done":
      // A part build names what it added (v1.2 D45).
      return d.part
        ? `Build done. ${d.request} is ready`
        : "Build done. The course is ready"
    case "not_built":
      return d.notBuiltReason ? `Not built: ${d.notBuiltReason}` : "Not built"
    case "cancelled":
      return "Build cancelled"
  }
}

/**
 * Lines and characters the build page shows of a request before *Show full
 * request* (#61). `lines` is the `line-clamp-6` in build-view.tsx.
 */
export const REQUEST_PREVIEW = { lines: 6, chars: 480 } as const

/**
 * Whether the build page previews a request instead of showing it all
 * (#61). Display only: the saved request is never trimmed.
 */
export function isLongRequest(text: string): boolean {
  return (
    text.length > REQUEST_PREVIEW.chars ||
    text.split("\n").length > REQUEST_PREVIEW.lines
  )
}

/** How many characters a one-line _Not built_ reason keeps (v1.2 D49). */
export const REASON_CHARS = 120

/**
 * A _Not built_ reason on one line (v1.2 D49): its first line that is not
 * blank, trimmed, and past 120 characters its first 120 and "…". Counts code
 * points, so a cut never splits one.
 */
export function oneLineReason(reason: string): string {
  const line =
    reason
      .split(/\r?\n/)
      .find((l) => l.trim() !== "")
      ?.trim() ?? ""
  const chars = [...line]
  return chars.length > REASON_CHARS
    ? `${chars.slice(0, REASON_CHARS).join("")}…`
    : line
}
