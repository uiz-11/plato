import Link from "next/link"
import { PlayIcon } from "lucide-react"

import { startSession } from "@/app/actions/sessions"
import { Badge } from "@/components/ui/badge"
import type { CourseHeaderView } from "@/lib/dal/course"

import { TryAgainButton } from "./builds/try-again"
import { BuildStatus } from "./builds/build-status"
import { CoverTile } from "./course-card"
import { CourseMenu } from "./course-menu"
import { PendingSubmit } from "./pending-submit"

/**
 * The course header (§9.4, WF-C1): cover tile, title, status badge, details
 * and the main button. It stays on every tab. The main button starts a
 * standard session on this course: due reviews first, then its next target
 * (WF-C1.1).
 *
 * One row from `lg`. From `md` to `lg` the sidebar leaves the header too
 * little width for a row, so the build status or the main button goes under
 * the title, left-aligned at its own width (#188).
 */
export function CourseHeader({ header }: { header: CourseHeaderView }) {
  return (
    <header
      data-slot="course-header"
      className="flex flex-col gap-4 lg:flex-row lg:items-center"
    >
      <div className="flex min-w-0 flex-1 items-center gap-4">
        {/* Wide enough for a 12-character label (§5.2). */}
        <CoverTile label={header.coverLabel} className="w-20" />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-2xl font-semibold">{header.title}</h1>
            {header.badge && (
              <Badge variant="secondary" data-status={header.status}>
                {header.badge}
              </Badge>
            )}
            {/* v1.4 C1, C6: right after the title and badge, wrapping with them. */}
            {header.deletion && (
              <CourseMenu
                courseId={header.courseId}
                title={header.title}
                deletion={header.deletion}
              />
            )}
          </div>
          <p className="text-xs text-muted-foreground">{header.meta}</p>
        </div>
      </div>
      {header.unbuilt && (
        // The next lesson or checkpoint is not built: its status, not a
        // button that does nothing (v1.2 FR-011, D31). On a phone it is one
        // full-width block where the button goes, as tall as the button, so
        // nothing moves when the part is ready (WF-I1).
        <div
          data-slot="course-build-status"
          className="flex min-h-11 w-full items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-muted px-3.5 text-sm md:min-h-9 md:w-auto md:justify-start md:self-start md:rounded-none md:bg-transparent md:px-0 lg:justify-end lg:self-auto"
        >
          <BuildStatus
            state={header.unbuilt.state}
            className="font-medium text-foreground"
          >
            {header.unbuilt.line}
          </BuildStatus>
          {header.unbuilt.retry && (
            <TryAgainButton
              courseId={header.courseId}
              {...header.unbuilt.retry}
              className="min-h-11 md:min-h-9"
            />
          )}
          {header.unbuilt.buildId && (
            <Link
              href={`/builds/${header.unbuilt.buildId}`}
              className="inline-flex min-h-11 items-center underline underline-offset-4 focus-ring md:min-h-0"
            >
              View build
            </Link>
          )}
        </div>
      )}
      {header.mainButton && (
        <form
          className="md:self-start lg:self-auto"
          action={startSession.bind(null, {
            kind: "standard",
            courseId: header.courseId,
            fromCourse: true,
          })}
        >
          <PendingSubmit
            size="lg"
            className="min-h-11 w-full md:min-h-9 md:w-auto"
          >
            <PlayIcon data-icon="inline-start" aria-hidden />
            {header.mainButton.label}
          </PendingSubmit>
        </form>
      )}
    </header>
  )
}
