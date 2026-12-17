import Link from "next/link"

import { BuildMenu } from "@/components/plato/builds/build-view"
import { BuildStatus } from "@/components/plato/builds/build-status"
import { PartMenu } from "@/components/plato/part-menu"
import { TryAgainButton } from "@/components/plato/builds/try-again"
import { NotBuiltReason } from "@/components/plato/builds/not-built-reason"
import { Content, type ContentContext } from "@/components/plato/content"
import { LessonBrief } from "@/components/plato/lesson-brief"
import { CorrectionsMark, RereadTitle } from "@/components/plato/reread-title"
import { ShowMore } from "@/components/plato/show-more"
import { StatusDot } from "@/components/plato/status-dot"
import { SyllabusMenu } from "@/components/plato/syllabus-menu"
import {
  getSyllabusView,
  type SyllabusLesson,
  type PartRow,
  type SyllabusModule,
} from "@/lib/dal/course"
import { CHECKPOINT_STATUS_DOT, LESSON_STATUS_DOT } from "@/lib/engine/labels"
import { failureSentence, partLabel } from "@/lib/builds/present"
import { cn } from "@/lib/utils"

// Syllabus (§9.4, spec F9, WF-C1): progress, the out-of-scope line, then each
// module's lessons and checkpoint with their exact status.
export default async function SyllabusPage(
  props: PageProps<"/courses/[courseId]/syllabus">
) {
  const { courseId } = await props.params
  const view = await getSyllabusView(courseId)
  const ctx: ContentContext = { courseId, surface: "course" }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{view.completed}</p>
        {view.partial && (
          <p className="text-sm text-muted-foreground">
            Plato builds each lesson when you get close to it.
          </p>
        )}
        {/* What the course leaves out (WF-C1.2). On a phone, 5 lines or more
            show as 3. The button looks 32 px tall and is 44 px to tap: the
            rest is below it, as a link can be in the line above. */}
        <div data-slot="out-of-scope">
          <ShowMore
            lines={3}
            from={5}
            phoneOnly
            more="Show more"
            className="text-sm"
            textClassName="text-muted-foreground"
            buttonClassName="relative mt-1.5 h-8 text-foreground underline after:absolute after:inset-x-0 after:top-0 after:-bottom-3"
          >
            <Content tree={view.outOfScope} ctx={ctx} />
          </ShowMore>
        </div>
        {/* The policy note is always there in full (v1 FR-025). */}
        {view.policyNote && (
          <p data-slot="policy-note" className="text-sm max-md:mt-1">
            <Content tree={view.policyNote} ctx={ctx} />
          </p>
        )}
      </div>
      {view.modules.map((m, i) => (
        <ModuleSection
          key={m.moduleId}
          module={m}
          number={i + 1}
          courseId={courseId}
        />
      ))}
    </div>
  )
}

function ModuleSection({
  module: m,
  number,
  courseId,
}: {
  module: SyllabusModule
  number: number
  courseId: string
}) {
  const id = `module-${m.moduleId}`
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h2 id={id} className="text-xs font-medium text-muted-foreground">
        Module {number} · {m.title}
      </h2>
      <ul className="flex flex-col divide-y">
        {m.lessons.map((l) => (
          <LessonRow key={l.lessonId} lesson={l} courseId={courseId} />
        ))}
        <li
          data-slot="checkpoint-row"
          data-status={m.checkpoint.status}
          className={ROW}
        >
          <RowTitle
            build={m.checkpoint.build}
            className={cn(TITLE, "text-sm font-medium")}
          >
            Checkpoint {m.checkpoint.number}
          </RowTitle>
          <div
            data-slot="row-status"
            className={cn(STATUS, m.checkpoint.build?.reason && TAP)}
          >
            {m.checkpoint.build ? (
              <PartState
                build={m.checkpoint.build}
                name={`Checkpoint ${m.checkpoint.number}`}
              />
            ) : (
              <StatusDot shape={CHECKPOINT_STATUS_DOT[m.checkpoint.status]}>
                {m.checkpoint.label}
              </StatusDot>
            )}
          </div>
          <div data-slot="row-action" className={ACTION}>
            {m.checkpoint.build && (
              <RowRetry
                build={m.checkpoint.build}
                courseId={courseId}
                kind="checkpoint"
                id={m.moduleId}
                name={`Checkpoint ${m.checkpoint.number}`}
              />
            )}
            {m.checkpoint.build?.offer && (
              <PartMenu
                courseId={courseId}
                kind="checkpoint"
                id={m.moduleId}
                name={`Checkpoint ${m.checkpoint.number}`}
                offer={m.checkpoint.build.offer}
                skipHint={false}
              />
            )}
          </div>
        </li>
      </ul>
    </section>
  )
}

function LessonRow({
  lesson: l,
  courseId,
}: {
  lesson: SyllabusLesson
  courseId: string
}) {
  const mark = l.corrections > 0 && l.status === "completed"
  const markClass =
    "min-h-11 cursor-pointer text-xs font-medium whitespace-nowrap text-muted-foreground underline underline-offset-4 focus-ring hover:text-foreground md:min-h-8"
  return (
    <li data-slot="lesson-row" data-status={l.status} className={ROW}>
      <RowTitle
        build={l.build}
        className={cn(TITLE, "text-sm")}
        reread={rereadOf(l, courseId)}
        lessonId={l.lessonId}
      >
        {l.number}. {l.title}
      </RowTitle>
      <div
        data-slot="row-status"
        className={cn(
          STATUS,
          (mark || l.build?.reason) && TAP,
          // The row's status takes no tap of its own over the title's link:
          // only the mark does, where it stands.
          mark && "max-md:pointer-events-none"
        )}
      >
        {l.build ? (
          <PartState build={l.build} name={`Lesson ${l.number}`} />
        ) : (
          <StatusDot shape={LESSON_STATUS_DOT[l.status]}>
            {l.statusLabel}
          </StatusDot>
        )}
        {mark && (
          // On a phone the mark follows the status (12 px, the row's gap).
          <CorrectionsMark
            lessonId={l.lessonId}
            lessonNumber={l.number}
            count={l.corrections}
            className={cn(markClass, "max-md:pointer-events-auto md:hidden")}
          />
        )}
      </div>
      <div data-slot="row-action" className={ACTION}>
        {l.build && (
          <RowRetry
            build={l.build}
            courseId={courseId}
            kind="lesson"
            id={l.lessonId}
            name={`Lesson ${l.number}`}
          />
        )}
        {l.build && isActive(l.build) ? (
          <BuildMenu
            buildId={l.build.buildId!}
            backToNotBuilt={false}
            part={`Lesson ${l.number}`}
          />
        ) : l.build?.offer ? (
          <PartMenu
            courseId={courseId}
            kind="lesson"
            id={l.lessonId}
            name={`Lesson ${l.number}`}
            offer={l.build.offer}
            skipHint
          />
        ) : mark ? (
          // On a computer the mark is in the action column.
          <CorrectionsMark
            lessonId={l.lessonId}
            lessonNumber={l.number}
            count={l.corrections}
            className={cn(markClass, "hidden md:inline-flex md:items-center")}
          />
        ) : l.menu ? (
          <SyllabusMenu
            courseId={courseId}
            lessonId={l.lessonId}
            number={l.number}
            title={l.title}
            offer={l.menu}
          />
        ) : null}
      </div>
    </li>
  )
}

/**
 * A lesson or checkpoint row (v1.5 D27, wireframes A2–A5): on a computer one
 * line, the title filling it, the status in a 200 px column and the action
 * (the corrections mark, ⋯, **Try again** or nothing) in a 112 px one, so
 * statuses start at one x and marks and ⋯ end at one x; on a phone two lines,
 * the title, then the status and the mark, with a 44 px column for ⋯.
 */
const ROW =
  "grid min-h-11 grid-cols-[minmax(0,1fr)_minmax(2.75rem,auto)] items-center gap-x-3 gap-y-1.5 py-3 md:gap-y-0 md:py-1 md:grid-cols-[minmax(0,1fr)_200px_112px]"
// Two lines of a title keep 8 px from the row's edge on a computer; one line
// leaves the row at 44 px.
const TITLE = "col-start-1 row-start-1 md:py-1"
// 44 px to tap on a phone: the link reaches over the row's padding and 12 px
// down, so one-line titles are spaced as the others are.
const LINK = "flex items-center focus-ring max-md:-my-3 max-md:py-3 md:min-h-8"
const STATUS =
  "col-start-1 row-start-2 flex min-w-0 items-center gap-3 md:col-start-2 md:row-start-1"
// On a phone a status with a control, the mark or why a part wasn't built, is
// 44 px tall; it reaches over the space around it, so the row looks as the
// others do. Where the title opens something and the mark is over it, the
// status takes no tap but the mark's own, so the title's link stays 44 px on
// either side of the mark.
const TAP = "max-md:-my-3"
const ACTION =
  "col-start-2 row-span-2 row-start-1 flex items-center justify-self-end md:col-start-3 md:row-span-1 md:w-full md:justify-end md:gap-2 md:justify-self-stretch"

/** A part with a build under way, which can be viewed and cancelled. */
function isActive(b: PartRow) {
  return b.buildId !== null && b.state !== "not_built"
}

/**
 * What a _Completed_ lesson's title opens: the whole lesson's brief, rendered
 * here with the page (v1.3 D15, D17).
 */
function rereadOf(l: SyllabusLesson, courseId: string) {
  if (!l.reread) return undefined
  return {
    lesson: {
      number: l.number,
      title: l.title,
      readMinutes: l.reread.readMinutes,
    },
    brief: (
      <LessonBrief
        brief={{
          courseId,
          lesson: l.reread.lesson,
          guessPicks: {},
          markdown: l.reread.markdown,
          corrections: l.reread.corrections,
        }}
        surface="course"
        reread
      />
    ),
  }
}

/**
 * A row's name; it opens the build page while the part is being built, and a
 * _Completed_ lesson's brief to reread (v1.3 FR-014, WF-M1).
 */
function RowTitle({
  build,
  className,
  reread,
  lessonId,
  children,
}: {
  build: PartRow | null
  className: string
  reread?: ReturnType<typeof rereadOf>
  lessonId?: string
  children: React.ReactNode
}) {
  const all = cn("min-w-0", className)
  if (reread && !(build && isActive(build)))
    return (
      <RereadTitle
        lesson={reread.lesson}
        lessonId={lessonId!}
        brief={reread.brief}
        className={cn(
          all,
          LINK,
          "cursor-pointer text-left hover:underline hover:underline-offset-4"
        )}
      >
        <span>{children}</span>
      </RereadTitle>
    )
  return build && isActive(build) ? (
    <Link href={`/builds/${build.buildId}`} className={cn(all, LINK)}>
      <span>{children}</span>
    </Link>
  ) : (
    <span className={all}>{children}</span>
  )
}

/** **Try again** in the row's action slot (v1.2 D48), where one is offered. */
function RowRetry({
  build,
  courseId,
  kind,
  id,
  name,
}: {
  build: PartRow | null
  courseId: string
  kind: "lesson" | "checkpoint"
  id: string
  name: string
}) {
  if (!build?.retry) return null
  return (
    <TryAgainButton
      courseId={courseId}
      kind={kind}
      id={id}
      label={name}
      size="sm"
      variant="outline"
      className="min-h-11 md:min-h-7"
    />
  )
}

function PartState({ build, name }: { build: PartRow; name: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <BuildStatus state={build.state}>{build.label}</BuildStatus>
      {build.reason && (
        <NotBuiltReason
          name={name}
          reason={failureSentence(
            build.reason,
            build.stage && {
              kind: "part",
              stage: build.stage,
              part: partLabel(name),
              offered: build.retry,
            }
          )}
          buildId={build.buildId!}
        />
      )}
    </span>
  )
}
