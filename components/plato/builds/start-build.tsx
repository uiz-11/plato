"use client"

import { createContext, useContext, useState } from "react"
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
  "Build it from Today or the Library once the connection is fixed."

interface Hosted {
  dialog: Dialog
  buildLater: string
  onDone?: () => void
}

/** Opens a dialog in the shell's host, which outlives the caller. */
const HostCtx = createContext<((h: Hosted) => void) | null>(null)

/**
 * Keeps start-build dialogs open while the caller unmounts: a request tile
 * moves from Requests to Builds when the action's refresh lands, which
 * would otherwise take its usage-limit dialog with it (FR-012).
 */
export function StartBuildHost({ children }: { children: React.ReactNode }) {
  const [hosted, setHosted] = useState<Hosted>({
    dialog: null,
    buildLater: BUILD_LATER_FROM_TODAY,
  })
  return (
    <HostCtx.Provider value={setHosted}>
      {children}
      <StartBuildDialogs
        dialog={hosted.dialog}
        buildLater={hosted.buildLater}
        dismiss={() => setHosted((h) => ({ ...h, dialog: null }))}
        close={() => {
          setHosted((h) => ({ ...h, dialog: null }))
          hosted.onDone?.()
        }}
      />
    </HostCtx.Provider>
  )
}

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
  const host = useContext(HostCtx)
  const [local, setLocal] = useState<Dialog>(null)

  function open(dialog: Dialog) {
    if (host) host({ dialog, buildLater, onDone })
    else setLocal(dialog)
  }

  function handle(result: StartResult) {
    if (result.ok) {
      if (result.usageLimited)
        return open({ kind: "usage", buildId: result.buildId })
      toast.success(BUILD_QUEUED)
      return onDone?.()
    }
    switch (result.reason) {
      case "connection":
        return open({ kind: "connection" })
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
        toast.error("This request can't be built now. Your request is saved.")
        break
    }
    router.refresh()
    onDone?.()
  }

  const dialogs = host ? null : (
    <StartBuildDialogs
      dialog={local}
      buildLater={buildLater}
      dismiss={() => setLocal(null)}
      close={() => {
        setLocal(null)
        onDone?.()
      }}
    />
  )

  return { handle, dialogs }
}

function StartBuildDialogs({
  dialog,
  buildLater,
  dismiss,
  close,
}: {
  dialog: Dialog
  buildLater: string
  /** Closes without running `onDone`: the learner navigates away. */
  dismiss: () => void
  /** Closes and runs `onDone`. */
  close: () => void
}) {
  return (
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
              onClick={dismiss}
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
                onClick={dismiss}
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
}
