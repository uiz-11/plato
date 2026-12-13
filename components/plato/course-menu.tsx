"use client"

import { useState } from "react"
import { EllipsisIcon } from "lucide-react"

import { deleteCourse } from "@/app/actions/delete"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  COURSE_BUILD_LINE,
  COURSE_FAILED,
  COURSE_LAST,
  COURSE_LEAD,
  courseLines,
  courseTitle,
  courseToast,
  type CourseDeletion,
} from "@/lib/courses/delete-copy"

import { useIsMobile } from "@/hooks/use-mobile"

import { DeleteDialog } from "./delete-dialog"

/**
 * ⋯ after the course title, with **Delete course…** (v1.4 C1, C6; D49): a
 * quiet icon button, the menu under it, left-aligned to it from `md` and
 * right-aligned on a phone so it stays on screen.
 */
export function CourseMenu({
  courseId,
  title,
  deletion,
}: {
  courseId: string
  title: string
  deletion: CourseDeletion
}) {
  const [confirm, setConfirm] = useState(false)
  const phone = useIsMobile()
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Course actions"
              data-slot="course-menu"
              className="size-11 md:size-8"
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={phone ? "end" : "start"}
          className="w-48"
          data-slot="course-menu-content"
        >
          <DropdownMenuItem
            className="min-h-11 md:min-h-8"
            variant="destructive"
            onClick={() => setConfirm(true)}
          >
            Delete course…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={courseTitle(title)}
        confirmLabel="Delete course"
        failedLine={COURSE_FAILED}
        successToast={courseToast(title)}
        courseId={courseId}
        remove={() => deleteCourse(courseId)}
      >
        <p>{COURSE_LEAD}</p>
        <ul className="mt-2 list-disc pl-5 text-left">
          {courseLines(deletion).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {deletion.building && <p className="mt-2">{COURSE_BUILD_LINE}</p>}
        <p className="mt-2">{COURSE_LAST}</p>
      </DeleteDialog>
    </>
  )
}
