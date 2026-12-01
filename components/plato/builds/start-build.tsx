"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import type { StartResult } from "@/lib/builds/requests"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { MANAGE_USAGE_URL } from "@/lib/chatgpt/provider"
import { cn } from "@/lib/utils"

// What happens after an action that starts a build (spec FR-007, FR-012;
// WF-B1–B3): a toast when it queued, one dialog for every connection
// problem, and one for the usage limit, with the same words at every entry
// point.

export const BUILD_QUEUED =
  "Your course is building. Follow it from Today or the build page."

/** The usage-limit message, the same at every entry point (FR-012). */
export const USAGE_LIMIT = {
  title: "Usage limit reached",
  text: "Your progress is saved. To continue, check your plan or any limit you set for Plato in ChatGPT settings.",
} as const

/** *Manage usage* as a button-styled link to ChatGPT (FR-005). */
export function ManageUsageButton({
  variant = "default",
  className,
}: {
  variant?: "default" | "outline" | "ghost"
  className?: string
}) {
  return (
    <a
      href={MANAGE_USAGE_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(buttonVariants({ variant }), className)}
    >
      Manage usage
      <span className="sr-only"> (opens ChatGPT)</span>
    </a>
  )
}

type Dialog = null | { kind: "connection" } | { kind: "usage"; buildId: string }

/** Where the connection dialog says the request builds from later. */
const BUILD_LATER_FROM_TODAY =
  "Build it from Today once the connection is fixed."

/**
 * Handles a `StartResult`. `onDone` runs once the learner is finished here:
 * after the toast, or when a dialog closes. `buildLater` tells the learner
 * where to try again after fixing the connection.
 */
export function useStartBuild(
  onDone?: () => void,
  buildLater: string = BUILD_LATER_FROM_TODAY
) {
  const router = useRouter()
  const [dialog, setDialog] = useState<Dialog>(null)

  function close() {
    setDialog(null)
    onDone?.()
  }

  function handle(result: StartResult) {
    if (result.ok) {
      if (result.usageLimited)
        return setDialog({ kind: "usage", buildId: result.buildId })
      toast.success(BUILD_QUEUED)
      return onDone?.()
    }
    switch (result.reason) {
      case "connection":
        return setDialog({ kind: "connection" })
      case "reserved":
        toast.error("The operator is building this request.")
        break
      case "active":
        if (result.buildId) {
          const id = result.buildId
          toast("This request is already building.", {
            action: {
              label: "View build",
              onClick: () => router.push(`/builds/${id}`),
            },
          })
        } else toast("This request is already building.")
        break
      case "unavailable":
        toast.error("This request can't be built now.")
        break
    }
    router.refresh()
    onDone?.()
  }

  const dialogs = (
    <>
      <AlertDialog
        open={dialog?.kind === "connection"}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Fix your ChatGPT connection</AlertDialogTitle>
            <AlertDialogDescription>
              Your request is saved. {buildLater}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={close}>
              Not now
            </Button>
            <Link
              href="/settings"
              className={buttonVariants()}
              onClick={() => setDialog(null)}
            >
              Go to Settings
            </Link>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={dialog?.kind === "usage"}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{USAGE_LIMIT.title}</AlertDialogTitle>
            <AlertDialogDescription>{USAGE_LIMIT.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {dialog?.kind === "usage" && (
              <Link
                href={`/builds/${dialog.buildId}`}
                className={buttonVariants({ variant: "outline" })}
                onClick={() => setDialog(null)}
              >
                View build
              </Link>
            )}
            <ManageUsageButton />
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )

  return { handle, dialogs }
}
