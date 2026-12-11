"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { EllipsisIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { setHideTimer } from "@/app/actions/settings"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { lessonSkippedToast } from "@/lib/engine/labels"
import { cn } from "@/lib/utils"
import {
  minutesUsedLabel,
  timeLeft,
  timeUpLine,
  type ExpectedPosition,
  type TimeUpPlace,
} from "@/lib/engine/player"
import type { SessionKind } from "@/lib/engine/types"

import { newEventId, usePlayer } from "./runtime"
import { TimeUpProvider } from "./time-up"

/** The lesson ⋯ *Mark as skipped* skips, and where the server has it. */
export interface SkipTarget {
  lessonId: string
  number: number
  /** The unit's loaded position, used until the unit reports its own. */
  expected: ExpectedPosition
}

export interface FrameProps {
  kind: SessionKind
  /** The stored `active_ms`: what an ended session used. */
  activeMs: number
  minutes: number
  hideTimer: boolean
  /** Where × goes from an end screen (#28). */
  returnTo: string
  title: string
  subtitle: string | null
  tag: string | null
  timer: "live" | "used" | "none"
  /** The progress row under the top bar, when the frame draws it. */
  progress?: React.ReactNode
  /** *Mark as skipped* in ⋯, while a lesson is the current unit (§9.2). */
  skip?: SkipTarget | null
  /** Where the learner is, for the time-up line (v1.3 D33). */
  timeUp?: TimeUpPlace | null
  children: React.ReactNode
}

/**
 * Re-renders every second while the tab is visible, for the timer and the
 * time-up line, which shows with the timer hidden too (v1.3 D33).
 */
function useTick(on: boolean) {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!on) return
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setTick((t) => t + 1)
    }, 1000)
    return () => clearInterval(id)
  }, [on])
}

/**
 * The player frame (§9.2, WF-D): × · title (subtitle and tag) · timer · ⋯,
 * then the progress row, the item near the top and its actions at the
 * bottom. The timer pauses while the tab is hidden and is not a live region,
 * so nothing is announced as it changes (WF-J).
 */
export function PlayerFrame({
  kind,
  activeMs,
  minutes,
  hideTimer: initialHide,
  returnTo,
  title,
  subtitle,
  tag,
  timer,
  progress,
  skip = null,
  timeUp = null,
  children,
}: FrameProps) {
  const player = usePlayer()
  const [hidden, setHidden] = useState(initialHide)
  const [exiting, startExit] = useTransition()
  const [, startSkip] = useTransition()
  const skipToasts = useRef(new Set<string | number>())
  // After *Mark as skipped* the next unit takes focus (ArrivalFocus), so the
  // closing menu must not hand it back to ⋯.
  const skipChosen = useRef(false)
  const more = useRef<HTMLButtonElement>(null)
  // The toast's Undo belongs to this session's player: leaving it (×, Back to
  // Today, a new session) takes the toast away.
  useEffect(
    () => () => {
      for (const id of skipToasts.current) toast.dismiss(id)
    },
    []
  )
  const router = useRouter()
  const ended = timer !== "live"
  useTick(timer === "live")

  const toggleTimer = () => {
    const next = !hidden
    setHidden(next)
    setHideTimer(next).catch(() => {
      // The choice still holds on this screen; it is only not remembered.
    })
  }

  // The player's *Mark as skipped* (§7.7): the session moves on to its next
  // target, and the toast's Undo returns to the lesson where it stopped.
  const skipLesson = (s: SkipTarget) => {
    const reported = player.current()
    const expected =
      reported?.session.unit === "lesson" &&
      reported.session.lessonId === s.lessonId
        ? reported
        : s.expected
    const id = newEventId()
    startSkip(async () => {
      const ok = await player.finish({ kind: "skip-lesson" }, expected, { id })
      if (!ok) {
        // No new unit took focus, and the menu will not restore it: focus is
        // on the page, or still in the menu while it animates closed.
        const active = document.activeElement
        if (
          !active ||
          active === document.body ||
          active.closest('[role="menu"]')
        )
          more.current?.focus()
        return
      }
      const toastId = toast(lessonSkippedToast(s.number), {
        // Long enough to reach Undo by keyboard or screen reader.
        duration: 10_000,
        action: {
          label: "Undo",
          onClick: () => startSkip(() => player.undoSkip(s.lessonId, id)),
        },
        onDismiss: () => skipToasts.current.delete(toastId),
        onAutoClose: () => skipToasts.current.delete(toastId),
      })
      skipToasts.current.add(toastId)
    })
  }

  const left =
    timer === "live" ? timeLeft(kind, minutes, player.activeMs()) : null
  const time = left
    ? left.label
    : timer === "used"
      ? minutesUsedLabel(activeMs)
      : null

  // The unit's own report wins: Recall exercises move on to step 5 locally.
  const place: TimeUpPlace | null =
    timeUp?.unit === "lesson" && player.lessonStep
      ? { ...timeUp, step: player.lessonStep.step }
      : timeUp
  const line = left?.up && place && !player.asking ? timeUpLine(place) : null

  // Announced once when it appears or changes, politely (L1 note 2).
  const said = useRef<string | null>(null)
  useEffect(() => {
    if (line && line !== said.current) player.announce(line)
    said.current = line
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line])

  return (
    <div className="flex min-h-svh flex-col">
      <header
        data-slot="player-header"
        className="sticky top-0 z-10 flex h-(--player-header-h) items-center gap-2 border-b bg-background px-2 md:px-4"
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label={ended ? "Close session" : "Exit session, progress saved"}
          className="size-11 shrink-0 md:size-8"
          disabled={exiting || player.busy}
          onClick={() =>
            // On the end screens the session is already over (§7.7).
            ended ? router.replace(returnTo) : startExit(() => player.exit())
          }
        >
          <XIcon aria-hidden />
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h1 className="truncate text-sm font-medium">{title}</h1>
          {subtitle ? (
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              {subtitle}
            </span>
          ) : null}
          {tag ? <Badge variant="outline">{tag}</Badge> : null}
        </div>
        {player.saving ? (
          <span className="text-xs text-muted-foreground">Saving…</span>
        ) : null}
        {time !== null && !hidden ? (
          <span
            data-slot="player-timer"
            // Time's up in the foreground colour (L1 note 1, v1.3 D33).
            className={cn(
              "text-xs whitespace-nowrap tabular-nums",
              left?.up ? "text-foreground" : "text-muted-foreground"
            )}
          >
            {time}
          </span>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                ref={more}
                aria-label="More"
                className="size-11 shrink-0 md:size-8"
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-40"
            finalFocus={() => {
              const restore = !skipChosen.current
              skipChosen.current = false
              return restore
            }}
          >
            <DropdownMenuItem
              className="min-h-11 md:min-h-0"
              onClick={toggleTimer}
            >
              {hidden ? "Show timer" : "Hide timer"}
            </DropdownMenuItem>
            {skip ? (
              <DropdownMenuItem
                className="min-h-11 md:min-h-0"
                disabled={player.busy}
                onClick={() => {
                  skipChosen.current = true
                  skipLesson(skip)
                }}
              >
                Mark as skipped
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <main
        data-slot="player-main"
        className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6"
      >
        {progress}
        <TimeUpProvider value={line}>{children}</TimeUpProvider>
      </main>
    </div>
  )
}
