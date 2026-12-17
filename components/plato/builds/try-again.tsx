"use client"

// **Try again** on a lesson or checkpoint that ended *Not built* (v1.2 FR-006,
// decisions D47, D48; wireframe B4). One control and one confirmation for
// every place that offers it: the build page here, and Syllabus rows, the
// course header and Today in T009. The caller hides it while ChatGPT cannot
// build (wireframe C2).

import { useState, useTransition } from "react"
import { unstable_rethrow, useRouter } from "next/navigation"
import { toast } from "sonner"

import { tryAgain } from "@/app/actions/requests"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"

export function TryAgainButton({
  courseId,
  kind,
  id,
  label,
  size = "default",
  variant = "default",
  className,
}: {
  courseId: string
  kind: "lesson" | "checkpoint"
  /** The lesson id, or the checkpoint's module id. */
  id: string
  /** "Lesson 3" or "Checkpoint 1". */
  label: string
  size?: "sm" | "default"
  /** A Syllabus row's is an outline button; Today's and the build page's are solid (WF-A, B2). */
  variant?: "default" | "outline"
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const router = useRouter()

  const confirm = () => {
    setOpen(false)
    startTransition(async () => {
      try {
        const r = await tryAgain(courseId, kind, id)
        if (r.ok) router.push(`/builds/${r.buildId}`)
        else if (r.reason === "connection")
          toast.error(`ChatGPT can't build ${label} now. Check Settings.`)
        else if (r.reason === "not_failed")
          toast(`${label} is no longer waiting to be tried again.`)
        else toast.error(`Couldn't build ${label} again. Try later.`)
      } catch (err) {
        unstable_rethrow(err)
        toast.error("Couldn't reach Plato. Try again.")
      }
      router.refresh()
    })
  }

  return (
    <>
      <Button
        size={size}
        variant={variant}
        className={className}
        disabled={pending}
        aria-label={`Try again to build ${label}`}
        onClick={() => setOpen(true)}
      >
        Try again
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Build {label} again?</AlertDialogTitle>
            <AlertDialogDescription>
              This uses your ChatGPT plan again. Only {label} is rebuilt. Your
              other lessons and progress don&apos;t change.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={confirm}>
              Build again
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
