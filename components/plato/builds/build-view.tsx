"use client"

import { useEffect, useId, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { unstable_rethrow, useRouter } from "next/navigation"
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

import {
  cancelBuild,
  continueBuild,
  startOverBuild,
} from "@/app/actions/requests"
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  activityByStage,
  announcement,
  currentActivity,
  formatAgo,
  formatDuration,
  isLongRequest,
  STAGE_LABELS,
  stageStatusText,
  stageSummary,
  statusLine,
} from "@/lib/builds/present"
import type { ActivityView, BuildDetail, StageView } from "@/lib/builds/view"
import type { BuildPageView } from "@/lib/dal/builds"
import { COURSE_MISSING } from "@/lib/engine/status"
import { cn } from "@/lib/utils"

import { useBuildEvents } from "./build-events"
import { ManageUsageButton, USAGE_LIMIT, useStartBuild } from "./start-build"
import { TryAgainButton } from "./try-again"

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

/** 44px tall on phone (WF-I); the standard button size from md up (#64). */
const TAP = "min-h-11 md:min-h-0"

export function BuildView({ view }: { view: BuildPageView }) {
  const live = useBuildEvents().detail
  // The stream's copy once it arrives; the server's until then.
  const d: BuildDetail = live && live.id === view.detail.id ? live : view.detail
  const now = useNow()
  const active = ACTIVE.has(d.state)
  const logs = activityByStage(d.activity)

  return (
    <>
      <Announcer detail={d} />
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold break-words md:text-3xl">
            {d.request}
          </h1>
          <p
            data-slot="build-status"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
          >
            <span suppressHydrationWarning>{statusLine(d, now)}</span>
            {active && view.connection === "connected" && <PlanUsage />}
          </p>
        </div>
        {active && (
          <BuildMenu buildId={d.id} startOver={view.startOverOf !== null} />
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
function Announcer({ detail }: { detail: BuildDetail }) {
  const text = announcement(detail)
  const [prev, setPrev] = useState(text)
  const [said, setSaid] = useState("")
  if (text !== prev) {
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

function Stage({
  stage,
  current,
  log,
}: {
  stage: StageView
  current: boolean
  log: ActivityView[]
}) {
  const Icon = STAGE_ICON[stage.status]
  const label = STAGE_LABELS[stage.stage]
  const summary =
    stage.status === "passed" ? stageSummary(stage.stage, stage.result) : null
  const status = stageStatusText(stage)
  const head = (
    <>
      <Icon
        aria-hidden
        className={cn(
          "size-4 shrink-0",
          (stage.status === "running" || stage.status === "fixing") &&
            "animate-spin motion-reduce:animate-none",
          stage.status === "waiting" && "text-muted-foreground"
        )}
      />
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
      data-status={stage.status}
      aria-current={current ? "step" : undefined}
    >
      <div className="flex min-h-8 items-center gap-2">{head}</div>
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

/** A runnable action with its pending state and failure toast. */
function useAction() {
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  function run<T>(action: () => Promise<T>, then: (r: T) => void) {
    startTransition(async () => {
      try {
        then(await action())
      } catch (err) {
        unstable_rethrow(err)
        toast.error("Couldn't reach Plato. Try again.")
      }
      router.refresh()
    })
  }
  return { pending, run }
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
  const [confirmStart, setConfirmStart] = useState(false)
  // A start-over that keeps the passed stages is a retry, not a restart.
  const resumeAt = view.startOverAt ? STAGE_LABELS[view.startOverAt] : null
  const startLabel = resumeAt ? "Try again" : "Start over"
  // A failed request has no Build course on Today: start over from here.
  const { handle, dialogs } = useStartBuild(
    undefined,
    "Try again from this page once the connection is fixed."
  )
  const router = useRouter()

  const proceed = () =>
    run(
      () => continueBuild(d.id),
      (r) => {
        if (!r.ok && r.reason === "connection")
          toast.error("Connect ChatGPT in Settings to continue.")
        else if (!r.ok && r.reason === "automatic")
          toast("This build resumes by itself once ChatGPT is fixed.")
        else if (!r.ok && r.reason === "not_paused")
          toast("This build is no longer paused.")
      }
    )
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
            {d.notBuiltReason} It was{" "}
            <Link
              href={`/builds/${part.retriedAs}`}
              className="rounded-sm underline underline-offset-4 focus-ring"
            >
              tried again
            </Link>
            .
          </>
        ) : (
          d.notBuiltReason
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
      } else if (view.canStartOver) {
        title = "Couldn't build this course"
        text = d.notBuiltReason
        actions = (
          <Button
            onClick={() => setConfirmStart(true)}
            disabled={pending}
            className={TAP}
          >
            {startLabel}
          </Button>
        )
      } else if (view.laterBuild) {
        // Started over since, from another tab: follow that build.
        title = "Not built"
        text = (
          <>
            {d.notBuiltReason} This request was{" "}
            <Link
              href={`/builds/${view.laterBuild}`}
              className="rounded-sm underline underline-offset-4 focus-ring"
            >
              built again
            </Link>
            .
          </>
        )
      } else if (view.laterByOperator) {
        title = "Not built"
        text =
          `${d.notBuiltReason ?? ""} The operator has built this request since.`.trim()
      } else {
        title = "Not built"
        text = (
          <>
            {d.notBuiltReason} Try rephrasing it as a{" "}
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
      // Cancelling a start-over restores the earlier outcome (FR-010).
      text = view.startOverOf ? (
        <>
          Your request is back to its{" "}
          <Link
            href={`/builds/${view.startOverOf}`}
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

      <AlertDialog open={confirmStart} onOpenChange={setConfirmStart}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {resumeAt ? `Try ${resumeAt} again?` : "Start over?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {resumeAt
                ? `This keeps the stages that passed and picks up at ${resumeAt}. It uses your ChatGPT plan again.`
                : "This rebuilds the course from the beginning and uses your ChatGPT plan again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirmStart(false)}>
              Not now
            </Button>
            <Button
              disabled={pending}
              onClick={() => {
                setConfirmStart(false)
                run(
                  () => startOverBuild(d.id),
                  (r) => {
                    handle(r)
                    // A usage-limit dialog links to the new build itself;
                    // navigating now would unmount it.
                    if (r.ok && !r.usageLimited)
                      router.push(`/builds/${r.buildId}`)
                  }
                )
              }}
            >
              {startLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {dialogs}
    </>
  )
}

/**
 * ⋯ with **Cancel build**, which confirms first (WF-D4). A *Syllabus* row
 * names its `part` and also offers **View build** (v1.2 WF-C1).
 */
export function BuildMenu({
  buildId,
  startOver,
  part,
}: {
  part?: string
  buildId: string
  /** A start-over: cancelling restores the earlier *Not built* (FR-010). */
  startOver: boolean
}) {
  const [confirm, setConfirm] = useState(false)
  const { pending, run } = useAction()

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
        else if (r.reason === "published")
          toast("The course was already published.")
        else if (r.reason === "ended") toast("This build has already ended.")
      }
    )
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
        <DropdownMenuContent align="end" className="w-48">
          {part && (
            <DropdownMenuItem
              className="min-h-11 md:min-h-8"
              render={<Link href={`/builds/${buildId}`} />}
            >
              View build
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="min-h-11 md:min-h-8"
            variant="destructive"
            onClick={() => setConfirm(true)}
          >
            Cancel build
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this build?</AlertDialogTitle>
            <AlertDialogDescription>
              Usage so far still counts toward your ChatGPT plan.{" "}
              {part
                ? `${part} goes back to how it was before this build.`
                : startOver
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
    </>
  )
}
