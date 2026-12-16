// How the build page words a build (spec FR-015; WF-D1–D4). Pure, so the
// rules are tested without a browser.

import { STAGE_LABELS } from "@/lib/builder/machine"
import {
  MAX_GATE_ATTEMPTS,
  REBUILD_STAGES,
  type BuildStage,
  type RebuildStage,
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
      // The learner's pause says so, with no card (v1.4 B3, B11; D38).
      if (b.pauseReason === "learner")
        return b.startedAt === null
          ? "Paused by you · waiting to start"
          : `Paused by you · after ${formatDuration((b.progressAt ?? at) - since)}`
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

/**
 * What a pause waits for, by the step now running (v1.4 B2; D39): the
 * search for sources, a source fetch, any other ChatGPT call, or a step of
 * Plato's own.
 */
export function runningCall(
  step: { kind: "model" | "tool"; name: string } | null
): string {
  if (!step) return "step"
  if (step.kind === "model")
    return step.name === "find sources" ? "search" : "ChatGPT call"
  // The tool loop names a tool step `tool <name>` (lib/builder/model.ts).
  return step.name === "tool web_fetch" ? "source fetch" : "step"
}

/**
 * The status line of a build page: a *Pausing…* build names the call it
 * waits for (v1.4 B2); otherwise `statusLine`.
 */
export function pageStatusLine(
  d: BuildDetail,
  at: number,
  canRebuild = false
): string {
  if (d.pausing)
    return `Pausing after the ${runningCall(d.runningStep)} now running`
  // A course's failed step and its tries, when it can be rebuilt; one that
  // cannot keeps today's line and card (v1.4 B4; D63).
  const failed = d.stages.find((s) => s.stage === d.stage)
  if (
    canRebuild &&
    d.state === "not_built" &&
    !d.part &&
    failed?.status === "failed"
  ) {
    const tries = Math.min(Math.max(failed.attempts, 1), MAX_GATE_ATTEMPTS)
    return `Not built · stopped at ${STAGE_LABELS[d.stage]} after ${plural(tries, "try", "tries")}`
  }
  return statusLine(d, at)
}

/** The current stage's line while it pauses (v1.4 B2). */
export function pausingStageText(d: BuildDetail): string {
  return `Finishing this ${runningCall(d.runningStep)}, then pausing`
}

/**
 * The status a stage shows. A *Queued* build has no stage running or
 * paused, so a stage left *Paused* by the learner's pause reads *Waiting*
 * until the build starts again (v1.4 D40).
 */
export function shownStageStatus(
  s: StageView,
  state: BuildSummary["state"]
): StageStatus {
  return state === "queued" && s.status === "paused" ? "waiting" : s.status
}

/** The build page's actions, in ⋯'s order (v1.4 actions table; D41; v1.5 B1). */
export const BUILD_ACTIONS = [
  "pause",
  "continue",
  "edit",
  "rebuild",
  "cancel",
  "delete",
] as const
export type BuildAction = (typeof BUILD_ACTIONS)[number]

export const BUILD_ACTION_LABEL: Record<BuildAction, string> = {
  pause: "Pause build",
  continue: "Continue build",
  edit: "Edit request…",
  rebuild: "Rebuild from a step…",
  cancel: "Cancel build",
  delete: "Delete request…",
}

/**
 * Which actions ⋯ offers for a build, top to bottom (v1.4 actions table).
 * **Pause build** while *Queued* or *Building* and not pausing; **Continue
 * build** once the learner paused it (Plato's pauses keep their card);
 * **Rebuild from a step…** for an outline build that is paused or *Not
 * built*, once a step has started; **Cancel build** while active;
 * **Delete request…** for an outline build while its request has no course:
 * every state but *Done* (D51). **Edit request…** when `editable`, which the
 * server decides by the table (v1.5 B; `BuildPageView.edit`), and never
 * while *Building* or pausing.
 */
export function buildActions(
  d: Pick<BuildDetail, "state" | "pauseReason" | "pausing" | "part" | "stages">,
  editable = false
): BuildAction[] {
  const outline = !d.part
  const started = d.stages.some((s) => s.status !== "waiting")
  const offered: Record<BuildAction, boolean> = {
    pause: d.state === "queued" || (d.state === "building" && !d.pausing),
    continue: d.state === "paused" && d.pauseReason === "learner",
    edit:
      editable &&
      outline &&
      (d.state === "queued" || d.state === "paused" || d.state === "not_built"),
    rebuild:
      outline && (d.state === "paused" || d.state === "not_built") && started,
    cancel:
      d.state === "queued" || d.state === "building" || d.state === "paused",
    // A request without a course (v1.4 D51): a Done outline build published one.
    delete: outline && d.state !== "done",
  }
  return BUILD_ACTIONS.filter((a) => offered[a])
}

/**
 * ⋯'s three groups, divided by lines (v1.5 B1): what moves the build on,
 * what redoes it, what ends it. A group with no item takes its divider with
 * it.
 */
export const BUILD_ACTION_GROUP: Record<BuildAction, 0 | 1 | 2> = {
  pause: 0,
  continue: 0,
  edit: 1,
  rebuild: 1,
  cancel: 2,
  delete: 2,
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
export function announcement(
  d: BuildDetail,
  /** The reason as the page shows it (`failureSentence`). */
  reason: string | null = d.notBuiltReason
): string {
  const stage = d.stages.find((s) => s.stage === d.stage)
  const label = STAGE_LABELS[d.stage]
  switch (d.state) {
    case "queued":
      return "Build queued"
    case "building":
      if (d.pausing) return `Build pausing at ${label}`
      return stage ? `${label}, ${stageStatusText(stage)}` : `Building ${label}`
    case "paused":
      return d.pauseReason === "learner"
        ? `Paused by you at ${label}`
        : `Build paused at ${label}`
    case "done":
      // A part build names what it added (v1.2 D45).
      return d.part
        ? `Build done. ${d.request} is ready`
        : "Build done. The course is ready"
    case "not_built":
      return reason ? `Not built: ${reason}` : "Not built"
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

/**
 * "Lesson 3: Why leap years exist" and "Lesson 3 from Recall" → "Lesson 3":
 * how a failure sentence names the part (v1.6 D).
 */
export function partLabel(name: string): string {
  return /^(Lesson|Checkpoint) \d+/.exec(name)?.[0] ?? name
}

/** The first part of a course build's sentence, by the step that failed. */
const COURSE_FAILED: Partial<Record<BuildStage, string>> = {
  key_questions: "The key questions for this course didn't pass Plato's checks",
  scope: "The course outline didn't pass Plato's checks",
  research: "The sources for this course didn't pass Plato's checks",
  publish: "The course couldn't be published",
}

/** The first part of a lesson's or checkpoint's, by the step that failed. */
const PART_FAILED: Partial<Record<BuildStage, (part: string) => string>> = {
  write: (p) => `${p}'s draft didn't pass Plato's checks`,
  check: (p) => `${p} didn't pass Plato's review`,
  publish: (p) => `${p} couldn't be added to the course`,
}

/**
 * Whether a course build's failure at `stage` is a request Key questions
 * declined, which keeps the model's own reason: it failed before its last
 * try (`startOverOpen`, FR-010).
 */
export function isDeclined(stage: BuildStage, attempts: number): boolean {
  return stage === "key_questions" && attempts < MAX_GATE_ATTEMPTS
}

/**
 * The one plain sentence for a step that failed its checks (v1.6 FR-010; D):
 * which part did not pass, then, when the state offers the action, what the
 * learner can do. A reason that is not a failed check (a declined request, a
 * missing course) or a step the table has no row for keeps its own words.
 * The technical reason stays in the build's activity.
 */
export function failureSentence(
  reason: string,
  f:
    | {
        kind: "course"
        stage: BuildStage
        /** `isDeclined` of the failed step. */
        declined: boolean
        /** Edit and Rebuild from a step are offered. */
        offered: boolean
      }
    | {
        kind: "part"
        stage: BuildStage
        /** "Lesson 4", "Checkpoint 1" (`partLabel`). */
        part: string
        /** Try again is offered. */
        offered: boolean
      }
    | null
    | undefined
): string {
  if (!f) return reason
  if (f.kind === "course") {
    const first = f.declined ? undefined : COURSE_FAILED[f.stage]
    if (!first) return reason
    return f.offered
      ? `${first}; you can edit your request or rebuild it from a step.`
      : `${first}.`
  }
  const first = PART_FAILED[f.stage]?.(f.part)
  if (!first) return reason
  return f.offered ? `${first}; you can try again.` : `${first}.`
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

export interface RebuildChoices {
  /** One per step that has started, in order; Publish never (v1.4 D61). */
  steps: { stage: RebuildStage; label: string; text: string }[]
  /** Chosen when the dialog opens. */
  chosen: RebuildStage
}

/**
 * What **Rebuild from a step…** offers (v1.4 B5, D61): each started step
 * with its result, and the build's current step chosen, or Research when
 * that is Publish.
 */
export function rebuildChoices(
  d: Pick<BuildDetail, "stage" | "stages">,
  keepsFiles = true
): RebuildChoices {
  const passed = (stage: string) =>
    d.stages.find((x) => x.stage === stage)?.status === "passed"
  const steps = REBUILD_STAGES.flatMap((stage, i) => {
    const s = d.stages.find((x) => x.stage === stage)
    if (!s || s.attempts < 1) return []
    // A later step keeps the ones before it, so each must have passed and
    // the build's files must still be there; from Key questions nothing is
    // kept (`rebuildFromStep`, D61).
    if (i > 0 && (!keepsFiles || !REBUILD_STAGES.slice(0, i).every(passed)))
      return []
    const word = STAGE_STATUS_LABEL[s.status].toLowerCase()
    const summary =
      s.status === "passed" ? stageSummary(stage, s.result)?.summary : null
    return [
      {
        stage,
        label: STAGE_LABELS[stage],
        text: summary ? `${word} · ${summary}` : word,
      },
    ]
  })
  // The build's own step, or Research after a failed Publish, when it is
  // listed; otherwise the last step that started, such as for a rebuild
  // paused before its first step ran (D61).
  const listed = (stage: string) => steps.find((s) => s.stage === stage)
  const chosen: RebuildStage =
    (listed(d.stage) ?? listed("research") ?? steps.at(-1))?.stage ??
    "key_questions"
  return { steps, chosen }
}

/** The sidebar line's button: ⅱ, ▷, or none (v1.4 B9; D55). */
export type PauseAllState = "pause" | "resume"

export const PAUSE_ALL_LABEL: Record<PauseAllState, string> = {
  pause: "Pause all builds",
  resume: "Resume all builds",
}

/**
 * The sidebar button's state from the active builds, by B9's table, its
 * rows checked top to bottom (D55): any build *Queued*, *Building* and not
 * pausing, or paused by Plato gives ⅱ; otherwise, with any build left,
 * every one is paused by the learner or *Pausing…* (which counts as the
 * learner's), so ▷; with no active build there is no button.
 */
export function pauseAllButton(
  builds: readonly Pick<BuildSummary, "state" | "pauseReason" | "pausing">[]
): PauseAllState | null {
  const pausable = builds.some(
    (b) =>
      b.state === "queued" ||
      (b.state === "building" && !b.pausing) ||
      (b.state === "paused" && b.pauseReason !== "learner")
  )
  if (pausable) return "pause"
  if (builds.length > 0) return "resume"
  return null
}
