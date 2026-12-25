"use client"

// The ⋯ on a subject's page or chat: its menu, the question, and the delete
// (v2.3 wireframes A and B; decisions D20 to D27, D35; v3 D109).

import { EllipsisIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { showTodayMessage } from "@/components/plato/today-message"
import { useWords } from "@/components/plato/words"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  holdRefreshes,
  releaseRefreshes,
  requestDelete,
} from "@/lib/tutor/deleting"
import { forgetLesson } from "@/lib/tutor/gone"
import { leaveTodayMessage } from "@/lib/tutor/today-message"
import { cn } from "@/lib/utils"
import { keepEnd } from "@/lib/words/fit"

export function SubjectMenu({
  id,
  name,
  about,
  page,
  list,
  className,
  onMissed,
}: {
  id: string
  name: string
  /** The sentences under the question: what goes with the subject. */
  about: ReactNode
  /** The address the learner is on while they have not left. */
  page: string
  /** The list of subjects, which shows the message. */
  list: string
  /** The ⋯ button's size and place. */
  className: string
  /** In place of the refresh that was skipped while a delete was on its way. */
  onMissed?: () => void
}) {
  const w = useWords()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<"asking" | "deleting" | "failed">("asking")
  // Set in the tick of the press; the disabled state comes a render later (D23).
  const busy = useRef(false)
  const confirm = useRef<HTMLButtonElement>(null)
  const deleting = state === "deleting"

  // Today refreshes as usual once this page is left (D26).
  useEffect(() => () => void releaseRefreshes(), [])

  // Once both buttons are back, the retry has the focus (D25).
  useEffect(() => {
    if (state === "failed") confirm.current?.focus()
  }, [state])

  const onOpenChange = (next: boolean) => {
    if (busy.current) return
    setOpen(next)
    if (next) return
    setState("asking")
    if (!releaseRefreshes()) return
    if (onMissed) onMissed()
    else router.refresh()
  }

  const onDelete = async () => {
    if (busy.current) return
    busy.current = true
    holdRefreshes()
    setState("deleting")
    const lessonIds = await requestDelete(id)
    if (lessonIds === null) {
      busy.current = false
      setState("failed")
      return
    }
    for (const lessonId of lessonIds) forgetLesson(lessonId)
    const text = w["today.deleted"](name)
    const at = window.location.pathname
    if (at === page) {
      // A full load, which drops the router's cache: Back would show the
      // subject's pages from it (D32).
      leaveTodayMessage(text)
      window.location.replace(list)
      return
    }
    // The learner left while the answer was on its way (D35). The refresh
    // drops the cache here.
    if (at === list) showTodayMessage(text)
    router.refresh()
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={w["names.subjectActions"]}
              className={className}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem
            variant="destructive"
            className="min-h-11 md:min-h-0"
            onClick={() => onOpenChange(true)}
          >
            {w["subject.deleteSubjectMenu"]}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">
              {keepEnd(w["subject.deleteName"](name))}
            </AlertDialogTitle>
            <AlertDialogDescription>{about}</AlertDialogDescription>
            {state === "failed" && (
              <p role="alert" className="text-sm text-destructive">
                {w["subject.couldntDelete"]}
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              {w["subject.cancel"]}
            </AlertDialogCancel>
            <AlertDialogAction
              ref={confirm}
              variant="destructive"
              disabled={deleting}
              onClick={onDelete}
            >
              {/* Both labels in one cell, so the width does not change (D23). */}
              <span className="grid justify-items-center *:[grid-area:1/1]">
                <span className={cn(deleting && "invisible")}>
                  {w["subject.deleteSubject"]}
                </span>
                <span className={cn(!deleting && "invisible")}>
                  {w["subject.deleting"]}
                </span>
              </span>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
