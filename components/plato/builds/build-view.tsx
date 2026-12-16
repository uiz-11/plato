"use client"

import { Fragment, useEffect, useId, useRef, useState } from "react"
import Link from "next/link"
import {
  CheckIcon,
  CircleIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CirclePauseIcon,
  EllipsisIcon,
  InfoIcon,
  LoaderCircleIcon,
  PauseIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import { cancelBuild, continueBuild, pauseBuild } from "@/app/actions/requests"
import { PlanUsage } from "@/components/plato/chatgpt/brand"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  activityByStage,
  announcement,
  BUILD_ACTION_GROUP,
  BUILD_ACTION_LABEL,
  buildActions,
  currentActivity,
  formatAgo,
  formatDuration,
  isLongRequest,
  failureSentence,
  isDeclined,
  partLabel,
  pageStatusLine,
  pausingStageText,
  shownStageStatus,
  STAGE_LABELS,
  stageStatusText,
  stageSummary,
  type BuildAction,
} from "@/lib/builds/present"
import type { ContinueResult } from "@/lib/builds/requests"
import type { ActivityView, BuildDetail, StageView } from "@/lib/builds/view"
import type { BuildPageView } from "@/lib/dal/builds"
import { COURSE_MISSING } from "@/lib/engine/status"
import { cn } from "@/lib/utils"

import { useBuildEvents } from "./build-events"
import { useEditRequest, type EditTarget } from "./edit-request"
import { RebuildDialog } from "./rebuild-dialog"
import { ManageUsageButton, USAGE_LIMIT } from "./start-build"
import type { RequestDeletion } from "@/lib/courses/delete-copy"

import { TryAgainButton } from "./try-again"
import { RequestDeleteDialog } from "../request-delete-dialog"
import { useAction } from "./use-action"

// The build page (spec FR-015, FR-016; WF-D1–D4): the only place with stages
// and detail. One terminal-style view: each stage, its status and its log.

/** Milliseconds since the epoch, ticking every second for elapsed times. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

const ACTIVE = new Set(["queued", "building", "paused"])

/** The state changed under an open menu or dialog (v1.4 B, "When the state changed"). */
const STALE = "This build changed. Check it and try again."

/**
 * The actions ⋯ shows on the build page. **Rebuild from a step…** (T008)
 * joins once it has its dialog (D41); **Delete request…** has T012's (D51).
 */
const SHOWN = new Set<BuildAction>([
  "pause",
  "continue",
  "edit",
  "rebuild",
  "cancel",
  "delete",
])

/** A refused **Continue build**, said as a toast. */
function continueRefused(r: ContinueResult) {
  if (r.ok) return
  if (r.reason === "connection")
    toast.error("Connect ChatGPT in Settings to continue.")
  else if (r.reason === "automatic")
    toast("This build resumes by itself once ChatGPT is fixed.")
  else toast(STALE)
}

/** 44px tall on phone (WF-I); the standard button size from md up (#64). */
const TAP = "min-h-11 md:min-h-0"

/**
 * A failed build's reason as the page words it (v1.6 FR-010; D): one plain
 * sentence, with its second part where the page offers the action; a
 * declined request and a missing course keep their own words.
 */
function failureReasonOf(
  d: BuildDetail,
  view: Pick<BuildPageView, "canRebuild" | "part">
): string | null {
  if (d.state !== "not_built" || d.notBuiltReason === null) return null
  const attempts = d.stages.find((s) => s.stage === d.stage)?.attempts ?? 0
  return failureSentence(
    d.notBuiltReason,
    d.part
      ? {
          kind: "part",
          stage: d.stage,
          part: view.part?.label ?? partLabel(d.request),
          offered: !!view.part?.canTryAgain,
        }
      : {
          kind: "course",
          stage: d.stage,
          declined: isDeclined(d.stage, attempts),
          offered: view.canRebuild,
        }
  )
}

export function BuildView({ view }: { view: BuildPageView }) {
  const live = useBuildEvents().detail
  // The stream's copy once it arrives; the server's until then. The
  // request's text is the server's: the stream sends it once, and an edit
  // changes it with no build event (v1.5 FR-006; D55).
  const d: BuildDetail =
    live && live.id === view.detail.id
      ? {
          ...live,
          request: view.detail.request,
          requestText: view.detail.requestText,
        }
      : view.detail
  const now = useNow()
  const active = ACTIVE.has(d.state)
  const logs = activityByStage(d.activity)
  // Edit only where the server offers it, for the state it rendered: the
  // stream can show a newer state before the page's refresh lands (D51).
  const edit =
    view.edit &&
    view.edit.seen.buildId === d.id &&
    view.edit.seen.state === d.state &&
    !d.pausing
      ? view.edit
      : null
  // Rebuild only where `rebuildFromStep` would take it (D60).
  const actions = buildActions(d, !!edit).filter(
    (a) => SHOWN.has(a) && (a !== "rebuild" || view.canRebuild)
  )
  // The reason as one plain sentence, in the card, the failed step's row and
  // what a screen reader hears (v1.6 FR-010; D). A rebuild or Try again that
  // the state offers ends it.
  const reason = failureReasonOf(d, view)
  // A failed outline step says why when the page has no card (B4; D63).
  const failedReason =
    d.state === "not_built" && !d.part && view.canRebuild ? reason : null

  return (
    <>
      <Announcer
        detail={d}
        reason={reason}
        // A failure is said once, with the second part that the page's own
        // render decides: the stream can bring `not_built` before it lands.
        settled={d.state !== "not_built" || view.detail.state === "not_built"}
      />
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold break-words md:text-3xl">
            {d.request}
          </h1>
          <p
            data-slot="build-status"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
          >
            <span
              suppressHydrationWarning
              className="inline-flex items-center gap-1.5"
            >
              {d.pausing && <PausingRing />}
              {pageStatusLine(d, now, view.canRebuild)}
            </span>
            {active && view.connection === "connected" && <PlanUsage />}
          </p>
        </div>
        {actions.length > 0 && (
          <BuildMenu
            buildId={d.id}
            backToNotBuilt={view.returnsTo !== null}
            actions={actions}
            detail={d}
            keepsFiles={view.rebuildKeepsFiles}
            edit={
              edit && {
                requestId: d.requestId,
                text: d.requestText,
                seen: edit.seen,
                offer: edit.offer,
              }
            }
            request={{
              requestId: d.requestId,
              text: d.requestText,
              hasBuild: true,
              building:
                d.state === "queued" ||
                d.state === "building" ||
                d.state === "paused",
            }}
          />
        )}
      </header>

      <BuildAlert view={view} detail={d} />

      {d.state === "building" && <Progress detail={d} now={now} />}

      <section aria-labelledby="build-stages" className="flex flex-col gap-2">
        <h2 id="build-stages" className="sr-only">
          Stages
        </h2>
        <ol
          data-slot="build-stages"
          className="flex flex-col gap-1 rounded-xl border bg-muted/30 p-3 font-mono text-sm"
        >
          {d.stages.map((s) => (
            <Stage
              key={s.stage}
              stage={s}
              current={s.stage === d.stage}
              shown={shownStageStatus(s, d.state)}
              pausing={d.pausing && s.stage === d.stage}
              pausingText={pausingStageText(d)}
              failedReason={s.stage === d.stage ? failedReason : null}
              log={logs.get(s.stage) ?? []}
            />
          ))}
        </ol>
      </section>

      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground focus-ring">
          Your request
        </summary>
        <RequestText text={d.requestText} />
      </details>
    </>
  )
}

/**
 * The saved request: in full when short, else a preview with a toggle
 * (#61). Display only; long unbroken strings wrap.
 */
function RequestText({ text }: { text: string }) {
  const [full, setFull] = useState(false)
  const long = isLongRequest(text)
  // Whether the clamp hides anything at this width: a long request that
  // still fits gets no toggle.
  const [clipped, setClipped] = useState(long)
  const ref = useRef<HTMLParagraphElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current
    if (!el || !long || full) return
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [long, full])
  return (
    <div className="mt-2 flex flex-col items-start gap-1">
      <p
        ref={ref}
        id={id}
        className={cn(
          "w-full [overflow-wrap:anywhere] whitespace-pre-wrap",
          // REQUEST_PREVIEW.lines
          long && !full && "line-clamp-6"
        )}
      >
        {text}
      </p>
      {long && (clipped || full) && (
        <Button
          variant="link"
          aria-expanded={full}
          aria-controls={id}
          onClick={() => setFull(!full)}
          className="h-auto min-h-11 px-0 md:min-h-0"
        >
          {full ? "Show less" : "Show full request"}
        </Button>
      )}
    </div>
  )
}

/**
 * Status and stage changes, read politely (WF-G). Not each log line or the
 * time since progress. Silent on first render.
 */
function Announcer({
  detail,
  reason,
  settled,
}: {
  detail: BuildDetail
  reason: string | null
  /** The page has rendered what `detail` says (D68). */
  settled: boolean
}) {
  const text = announcement(detail, reason)
  const [prev, setPrev] = useState(text)
  const [said, setSaid] = useState("")
  if (settled && text !== prev) {
    setPrev(text)
    setSaid(text)
  }
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {said}
    </p>
  )
}

/** Current activity and the time since progress (FR-015). */
function Progress({ detail, now }: { detail: BuildDetail; now: number }) {
  const latest = currentActivity(detail)
  const progressAt = detail.progressAt ?? detail.startedAt ?? detail.createdAt
  // Only the current stage's problems: an earlier stage's are resolved.
  const problem = [
    ...(activityByStage(detail.activity).get(detail.stage) ?? []),
  ]
    .reverse()
    .find((a) => a.kind === "problem" || a.kind === "retry")
  return (
    <div data-slot="build-progress" className="flex flex-col gap-1">
      {latest && <p className="text-base">{latest.message}</p>}
      <p className="text-xs text-muted-foreground" suppressHydrationWarning>
        {detail.stalled ? (
          <>
            Stalled: no progress for {formatDuration(now - progressAt)}.
            {problem ? ` Last problem: ${problem.message}.` : ""}
          </>
        ) : (
          <>Last progress {formatAgo(now - progressAt)}</>
        )}
      </p>
    </div>
  )
}

const STAGE_ICON = {
  waiting: CircleIcon,
  running: LoaderCircleIcon,
  fixing: LoaderCircleIcon,
  paused: PauseIcon,
  passed: CheckIcon,
  failed: XIcon,
} as const

/** The amber ring of a build that is pausing (v1.4 B2). */
function PausingRing({ className }: { className?: string }) {
  return (
    <LoaderCircleIcon
      aria-hidden
      data-slot="pausing-ring"
      className={cn(
        "size-4 shrink-0 animate-spin text-amber-600 motion-reduce:animate-none dark:text-amber-500",
        className
      )}
    />
  )
}

function Stage({
  stage,
  current,
  shown,
  pausing,
  pausingText,
  failedReason,
  log,
}: {
  stage: StageView
  current: boolean
  /** The status it shows, which a *Queued* build changes (D40). */
  shown: StageView["status"]
  /** The current stage of a build that is pausing (v1.4 B2). */
  pausing: boolean
  pausingText: string
  /** The reason a failed outline step shows on its row (B4; D63). */
  failedReason?: string | null
  log: ActivityView[]
}) {
  const Icon = STAGE_ICON[shown]
  const passed = stage.status === "passed"
  const label = STAGE_LABELS[stage.stage]
  const summary =
    stage.status === "passed" ? stageSummary(stage.stage, stage.result) : null
  const status = pausing
    ? pausingText
    : stageStatusText({ ...stage, status: shown })
  const head = (
    <>
      {pausing ? (
        // The status can wrap at phone width: the icon stays on its first line.
        <PausingRing className="mt-0.5" />
      ) : (
        <Icon
          aria-hidden
          className={cn(
            "size-4 shrink-0",
            // A status can wrap at phone width: the icon stays on its first line.
            !passed && "mt-0.5",
            (shown === "running" || shown === "fixing") &&
              "animate-spin motion-reduce:animate-none",
            shown === "waiting" && "text-muted-foreground"
          )}
        />
      )}
      <span className="font-medium">{label}</span>
      <span className="sr-only">, </span>
      <span className="text-muted-foreground">
        {summary ? summary.summary : status}
      </span>
    </>
  )

  // A passed stage is one line; › opens its result (WF-D1).
  if (stage.status === "passed")
    return (
      <li data-stage={stage.stage} data-status={stage.status}>
        <details>
          <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-sm focus-ring [&::-webkit-details-marker]:hidden">
            {head}
            <span className="sr-only">, Passed</span>
            <span aria-hidden className="ml-auto text-muted-foreground">
              ›
            </span>
          </summary>
          <div className="flex flex-col gap-1 py-1 pl-6 font-sans">
            {summary && summary.items.length > 0 && (
              <ul className="list-disc pl-4 text-xs">
                {summary.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            )}
            <Log entries={log} />
          </div>
        </details>
      </li>
    )

  return (
    <li
      data-stage={stage.stage}
      data-status={pausing ? "pausing" : shown}
      aria-current={current ? "step" : undefined}
    >
      <div
        // Aligned to the first line, so a wrapped status (B2 pausing, B4 failed) keeps the icon and the stage
        // name beside its first line; one line is the same height as centred.
        className="flex min-h-8 items-start gap-2 py-1.5"
      >
        {head}
      </div>
      {shown === "failed" && failedReason && (
        // On its own line from the step name's left edge, 10 px above the
        // next row (D2).
        <p
          data-slot="failed-reason"
          className="-mt-1 pb-1.5 pl-6 font-sans text-sm text-muted-foreground"
        >
          {failedReason}
        </p>
      )}
      {stage.status !== "waiting" && <Log entries={log} indent />}
    </li>
  )
}

function Log({
  entries,
  indent,
}: {
  entries: ActivityView[]
  indent?: boolean
}) {
  if (!entries.length) return null
  return (
    <ul
      aria-label="Activity"
      className={cn("flex flex-col text-xs", indent && "pl-6")}
    >
      {entries.map((a) => (
        <li
          key={a.id}
          className={cn(
            "flex gap-3",
            a.kind === "problem" && "text-destructive"
          )}
        >
          <time
            dateTime={new Date(a.at).toISOString()}
            className="shrink-0 text-muted-foreground tabular-nums"
            suppressHydrationWarning
          >
            {new Date(a.at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
          <span className="font-sans">{a.message}</span>
        </li>
      ))}
    </ul>
  )
}

/** The alert at the top of the page for each state (WF-D2–D4). */
function BuildAlert({
  view,
  detail: d,
}: {
  view: BuildPageView
  detail: BuildDetail
}) {
  const { pending, run } = useAction()
  const reason = failureReasonOf(d, view)

  const proceed = () => run(() => continueBuild(d.id), continueRefused)
  const continueButton = (
    <Button onClick={proceed} disabled={pending} className={TAP}>
      Continue build
    </Button>
  )

  let tone: "info" | "warn" | "done" | "fail" = "info"
  let title: string
  let text: React.ReactNode = null
  let actions: React.ReactNode = null

  switch (d.state) {
    case "queued":
      title = "Queued"
      text =
        d.queuePosition && d.queuePosition > 1
          ? "Starts when the builds ahead of it finish."
          : "Starts in a moment."
      break
    case "building":
      return null
    case "paused":
      // The learner's own pause has no card: the status line says it (B3).
      if (d.pauseReason === "learner") return null
      tone = "warn"
      switch (d.pauseReason) {
        case "usage_limit":
          title = USAGE_LIMIT.title
          text = USAGE_LIMIT.text
          actions = (
            <>
              <ManageUsageButton className={TAP} />
              <Button
                variant="outline"
                onClick={proceed}
                disabled={pending}
                className={TAP}
              >
                Continue build
              </Button>
            </>
          )
          break
        case "access_lost":
        case "not_eligible":
          title = "Fix your ChatGPT connection to continue"
          text = "Your build resumes where it left off."
          actions = (
            <Link href="/settings" className={cn(buttonVariants(), TAP)}>
              Go to Settings
            </Link>
          )
          break
        case "different_account": {
          title = "Paused until you continue"
          const started = view.accounts?.startedOn
          const using = view.accounts?.activeOn
          text =
            started && using
              ? `This build started on ${started}. Continuing uses ${using}'s plan.`
              : "This build started on a different ChatGPT account. Continuing uses the active account's plan."
          actions = continueButton
          break
        }
        default:
          title = "Paused until you continue"
          text =
            "ChatGPT was unavailable for a while, or the build was interrupted. Your progress is saved."
          actions = continueButton
      }
      break
    case "done":
      if (!view.course && view.detail.state === "done") {
        // Done, but its course is not in the catalog: the request shows
        // *Not built* with COURSE_MISSING, so the page must not say ready.
        // (A build the stream just finished waits for the server's render.)
        tone = "fail"
        title = "Not built"
        text = COURSE_MISSING
        break
      }
      tone = "done"
      // A lesson or checkpoint build names what it added (v1.2 D45).
      title = d.part
        ? `${d.request} is ready`
        : view.course
          ? `${view.course.title} is ready`
          : "The course is ready"
      text = view.course?.meta ?? null
      actions = view.course && (
        <Link
          href={`/courses/${view.course.id}`}
          className={cn(buttonVariants(), TAP)}
        >
          Open course
        </Link>
      )
      break
    case "not_built":
      tone = "fail"
      if (view.part) {
        // A lesson or checkpoint: its full reason, and Try again (D48).
        const part = view.part
        title = `${part.label} wasn't built`
        text = part.retriedAs ? (
          <>
            {reason} It was{" "}
            <Link
              href={`/builds/${part.retriedAs}`}
              className="rounded-sm underline underline-offset-4 focus-ring"
            >
              tried again
            </Link>
            .
          </>
        ) : (
          reason
        )
        actions = (
          <>
            {part.canTryAgain && (
              <TryAgainButton
                courseId={part.courseId}
                kind={part.kind}
                id={part.id}
                label={part.label}
                className={TAP}
              />
            )}
            <Link
              href={`/courses/${part.courseId}`}
              className={cn(buttonVariants({ variant: "outline" }), TAP)}
            >
              Back to course
            </Link>
          </>
        )
      } else if (view.canRebuild) {
        // No card and no button: the status line and the failed step say
        // it, and ⋯ rebuilds (B4; D63).
        return null
      } else if (view.laterBuild) {
        // Started over since, from another tab: follow that build.
        title = "Not built"
        text = (
          <>
            {reason} This request was{" "}
            <Link
              href={`/builds/${view.laterBuild}`}
              className="rounded-sm underline underline-offset-4 focus-ring"
            >
              built again
            </Link>
            .
          </>
        )
      } else {
        title = "Not built"
        text = (
          <>
            {reason} Try rephrasing it as a{" "}
            <Link
              href="/new"
              className="rounded-sm underline underline-offset-4 focus-ring"
            >
              new request
            </Link>
            .
          </>
        )
      }
      break
    case "cancelled":
      title = "Cancelled"
      // Cancelling a start-over or rebuild restores the earlier outcome
      // (FR-010); a paused build a rebuild replaced points to it (D64).
      text = view.rebuiltAs ? (
        <>
          This request was{" "}
          <Link
            href={`/builds/${view.rebuiltAs}`}
            className="rounded-sm underline underline-offset-4 focus-ring"
          >
            built again
          </Link>
          .
        </>
      ) : view.returnsTo ? (
        <>
          Your request is back to its{" "}
          <Link
            href={`/builds/${view.returnsTo}`}
            className="rounded-sm underline underline-offset-4 focus-ring"
          >
            earlier Not built result
          </Link>
          .
        </>
      ) : (
        "Your request is saved to build later."
      )
      break
  }

  const Icon = {
    info: InfoIcon,
    warn: CirclePauseIcon,
    done: CircleCheckIcon,
    fail: CircleAlertIcon,
  }[tone]
  return (
    <>
      {/* shadcn/ui's Alert (#64). A lasting page state, not an
          interruption: a region, not role=alert. */}
      <Alert
        role="region"
        aria-labelledby="build-alert"
        data-slot="build-alert"
        data-tone={tone}
        variant={tone === "fail" ? "destructive" : "default"}
        className={cn(
          tone === "warn" && "border-amber-500/50",
          tone === "done" && "border-emerald-600/40"
        )}
      >
        <Icon aria-hidden />
        <AlertTitle>
          <h2 id="build-alert">{title}</h2>
        </AlertTitle>
        {text && (
          <AlertDescription className="[overflow-wrap:anywhere]">
            {text}
          </AlertDescription>
        )}
        {actions && (
          <div className="mt-2 flex flex-wrap gap-2 group-has-[>svg]/alert:col-start-2">
            {actions}
          </div>
        )}
      </Alert>
    </>
  )
}

/**
 * ⋯ with the build's actions in the order of the v1.4 actions table;
 * **Cancel build** confirms first (WF-D4). A *Syllabus* row names its `part`,
 * offers **View build** and keeps only **Cancel build** (v1.2 WF-C1; D41).
 */
export function BuildMenu({
  buildId,
  backToNotBuilt,
  part,
  actions = ["cancel"],
  detail,
  keepsFiles = true,
  request,
  edit,
}: {
  /** What **Edit request…** opens its dialog on (v1.5 B1). */
  edit?: EditTarget | null
  part?: string
  /** What **Delete request…**'s dialog says (D51); an outline build's page. */
  request?: RequestDeletion
  buildId: string
  /** Cancelling restores an earlier *Not built* result (FR-010; D64). */
  backToNotBuilt: boolean
  /** What ⋯ offers, top to bottom (`buildActions`). */
  actions?: BuildAction[]
  /** The build's steps, for **Rebuild from a step…** (D61). */
  detail?: Pick<BuildDetail, "stage" | "stages">
  /** A rebuild can keep passed steps: the build's files are there (D61). */
  keepsFiles?: boolean
}) {
  const [confirm, setConfirm] = useState(false)
  const [rebuild, setRebuild] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { pending, run } = useAction()
  const editing = useEditRequest()

  function cancel() {
    setConfirm(false)
    run(
      () => cancelBuild(buildId),
      (r) => {
        if (r.cancelled)
          toast(
            part
              ? `${part} build cancelled.`
              : "Build cancelled. Your request is saved."
          )
        else toast(STALE)
      }
    )
  }

  const onSelect: Partial<Record<BuildAction, () => void>> = {
    pause: () =>
      run(
        () => pauseBuild(buildId),
        (r) => {
          if (!r.ok) toast(STALE)
        }
      ),
    continue: () => run(() => continueBuild(buildId), continueRefused),
    edit: edit ? () => editing.open(edit) : undefined,
    rebuild: () => setRebuild(true),
    cancel: () => setConfirm(true),
    delete: request ? () => setDeleting(true) : undefined,
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              disabled={pending}
              aria-label={part ? `${part} options` : "Build actions"}
              className="size-11 shrink-0 md:size-8"
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        {/* 44 px rows on a phone, 8 px apart (WF-I, B11). */}
        <DropdownMenuContent
          align="end"
          className="flex w-48 flex-col gap-2 md:gap-0"
        >
          {part && (
            <DropdownMenuItem
              className="min-h-11 md:min-h-8"
              render={<Link href={`/builds/${buildId}`} />}
            >
              View build
            </DropdownMenuItem>
          )}
          {actions.map((a, i) => (
            <Fragment key={a}>
              {/* v1.5 B1: a divider between groups; an empty group has none. */}
              {i > 0 &&
                BUILD_ACTION_GROUP[a] !==
                  BUILD_ACTION_GROUP[actions[i - 1]] && (
                  <DropdownMenuSeparator />
                )}
              <DropdownMenuItem
                className="min-h-11 md:min-h-8"
                disabled={pending}
                // Only Delete request… is red; Cancel build is plain (B1, C8).
                variant={a === "delete" ? "destructive" : "default"}
                onClick={onSelect[a]}
              >
                {BUILD_ACTION_LABEL[a]}
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {editing.dialog}
      {request && (
        <RequestDeleteDialog
          open={deleting}
          onOpenChange={setDeleting}
          deletion={request}
        />
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this build?</AlertDialogTitle>
            <AlertDialogDescription>
              Usage so far still counts toward your ChatGPT plan.{" "}
              {part
                ? `${part} goes back to how it was before this build.`
                : backToNotBuilt
                  ? "Your request goes back to its earlier Not built result."
                  : "Your request stays saved to build later."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Keep building
            </Button>
            <Button variant="destructive" onClick={cancel}>
              Cancel build
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {rebuild && detail && (
        <RebuildDialog
          buildId={buildId}
          detail={detail}
          keepsFiles={keepsFiles}
          open
          onOpenChange={setRebuild}
        />
      )}
    </>
  )
}
