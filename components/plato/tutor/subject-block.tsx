"use client"

// Today's blocks and the subject's bar: their buttons, the dialog when
// ChatGPT is not connected, the stream that refreshes them, and the run
// again when the subject's page opens (v2 wireframes C and D; decisions D83
// to D87).

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { skipRefresh } from "@/lib/tutor/deleting"
import { cn } from "@/lib/utils"

import { useWords } from "@/components/plato/words"
import { keepEnd } from "@/lib/words/fit"

async function post(subjectId: string, action: string) {
  const res = await fetch(
    `/api/subjects/${encodeURIComponent(subjectId)}/${action}`,
    { method: "POST" }
  )
  return (await res.json().catch(() => ({}))) as {
    lessonId?: string
    started?: boolean
  }
}

/**
 * Refreshes the page's server part at each line of `/api/subjects/events`,
 * and once each time the stream opens, the first time included; closed when
 * the page goes (D86).
 */
export function SubjectsLive() {
  const router = useRouter()
  useEffect(() => {
    const es = new EventSource("/api/subjects/events")
    let timer: ReturnType<typeof setTimeout> | null = null
    // Several wake-ups at once make one refresh.
    const refresh = () => {
      timer ??= setTimeout(() => {
        timer = null
        // Not while this page deletes its subject (v2.3 D26).
        if (!skipRefresh()) router.refresh()
      }, 100)
    }
    es.addEventListener("change", refresh)
    es.addEventListener("tick", refresh)
    // Once after the stream comes back from a drop (D86), and once when it
    // first opens: a change between the server's drawing and this moment
    // would otherwise wait for the minute.
    es.onopen = refresh
    return () => {
      es.close()
      if (timer) clearTimeout(timer)
    }
  }, [router])
  return null
}

/**
 * Opening the subject's page runs a stopped job again (D84): when its client
 * mounts, and when the browser shows it again from its back-forward cache.
 * A refresh of the server's part does neither.
 */
export function SubjectOpener({ subjectId }: { subjectId: string }) {
  const router = useRouter()
  useEffect(() => {
    const open = () => {
      void post(subjectId, "open")
        .then((r) => {
          if (r.started && !skipRefresh()) router.refresh()
        })
        .catch(() => {})
    }
    open()
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) open()
    }
    window.addEventListener("pageshow", onShow)
    return () => window.removeEventListener("pageshow", onShow)
  }, [subjectId, router])
  return null
}

export function FixConnectionDialog({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const w = useWords()
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {keepEnd(w["dialogs.fixYourChatgptConnection"])}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {w["dialogs.platoNeedsItToContinue"]}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={onClose}>
            {w["dialogs.notNow"]}
          </Button>
          <Link
            href="/settings/connections"
            className={buttonVariants()}
            onClick={onClose}
          >
            {w["dialogs.goToSettings"]}
          </Link>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export interface BlockButtonProps {
  subjectId: string
  /** The unended lesson, for Continue. */
  lessonId: string | null
  /** The action, as the list's key (D25). */
  label: "continue" | "start" | "tryAgain"
  /** Only the first block's Start or Continue is black (D87). */
  black: boolean
  connected: boolean
  className?: string
}

export function BlockButton({
  subjectId,
  lessonId,
  label,
  black,
  connected,
  className,
}: BlockButtonProps) {
  const w = useWords()
  const router = useRouter()
  const [fix, setFix] = useState(false)
  const busy = useRef(false)
  const [pending, setPending] = useState(false)

  const onClick = async () => {
    if (busy.current) return
    // Without ChatGPT, Start and Continue open the dialog and nothing starts;
    // Try again runs the job, which then stops as not connected (D85).
    if (label !== "tryAgain" && !connected) {
      setFix(true)
      return
    }
    if (label === "continue" && lessonId) {
      router.push(`/lesson/${lessonId}`)
      return
    }
    busy.current = true
    setPending(true)
    try {
      if (label === "start") {
        const r = await post(subjectId, "start")
        if (r.lessonId) router.push(`/lesson/${r.lessonId}`)
        else router.refresh()
      } else {
        await post(subjectId, "retry")
        router.refresh()
      }
    } catch {
      // Nothing changed; the stream's next line redraws the block.
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <>
      <Button
        variant={black && label !== "tryAgain" ? "default" : "outline"}
        onClick={onClick}
        disabled={pending}
        className={cn("h-11 px-4 text-sm md:h-9", className)}
      >
        {w[`today.${label}`]}
      </Button>
      <FixConnectionDialog open={fix} onClose={() => setFix(false)} />
    </>
  )
}
