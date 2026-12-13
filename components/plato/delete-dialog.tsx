"use client"

import { useRef, useState, useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { unstable_rethrow } from "next/navigation"
import { toast } from "sonner"

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"

import { afterDelete, clearCourseKeys } from "@/lib/courses/delete-copy"
import type { DeleteResult } from "@/lib/courses/delete"

/** 44 px tall on touch widths, stacked full width; 32 px from 768 (wireframes C7, WF-I). */
const TAP = "min-h-11 md:min-h-0"

/**
 * The confirm for **Delete course…** and **Delete request…** (v1.4 C2–C5,
 * C7, C8; D52, D53). It stays open while deleting and on a failure, with
 * **Try again**; on success, or when it is already gone, this tab drops the
 * course's draft keys, says so in a toast and opens Library.
 */
export function DeleteDialog({
  open,
  onOpenChange,
  title,
  children,
  confirmLabel,
  failedLine,
  successToast,
  courseId,
  remove,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  /** What goes: the list or the quoted request (C2, C8). */
  children: ReactNode
  /** "Delete course" or "Delete request". */
  confirmLabel: string
  /** C4's line, for the course or the request. */
  failedLine: string
  successToast: string
  /** The course whose draft keys this tab drops (D53); none for a request. */
  courseId?: string
  remove: () => Promise<DeleteResult>
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)

  function done() {
    if (courseId) {
      try {
        clearCourseKeys(window.localStorage, courseId)
      } catch {
        // Storage may be unavailable; the server dropped the drafts (T011).
      }
    }
    toast(successToast)
    router.push("/library")
  }

  function confirm() {
    setFailed(false)
    startTransition(async () => {
      let result: DeleteResult | "threw"
      try {
        result = await remove()
      } catch (err) {
        unstable_rethrow(err)
        result = "threw"
      }
      if (afterDelete(result) === "done") done()
      else setFailed(true)
    })
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Esc does nothing while deleting, so it can't close halfway (C3).
        if (pending && !next) return
        if (!next) setFailed(false)
        onOpenChange(next)
      }}
    >
      <AlertDialogContent initialFocus={cancel} data-slot="delete-dialog">
        {/* Left-aligned at every width, as wireframes C2, C7 and C8 draw it:
            a list and a quote read badly centered (design walkthrough). */}
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            {children}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {failedLine}
          </p>
        )}
        <AlertDialogFooter>
          <Button
            ref={cancel}
            variant="outline"
            className={TAP}
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            className={TAP}
            disabled={pending}
            onClick={confirm}
          >
            {pending ? "Deleting…" : failed ? "Try again" : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
