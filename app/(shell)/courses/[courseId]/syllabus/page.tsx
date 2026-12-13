import Link from "next/link"

import { BuildMenu } from "@/components/plato/builds/build-view"
import { BuildStatus } from "@/components/plato/builds/build-status"
import { PartMenu } from "@/components/plato/part-menu"
import { TryAgainButton } from "@/components/plato/builds/try-again"
import { NotBuiltReason } from "@/components/plato/builds/not-built-reason"
import { Content, type ContentContext } from "@/components/plato/content"
import { MasteryDisclosure } from "@/components/plato/mastery-disclosure"
import { LessonBrief } from "@/components/plato/lesson-brief"
import { MasteryMeter } from "@/components/plato/mastery-meter"
import { RereadTitle } from "@/components/plato/reread-title"
import { StatusDot } from "@/components/plato/status-dot"
import { SyllabusMenu } from "@/components/plato/syllabus-menu"
import {
  getSyllabusView,
  type SyllabusLesson,
  type PartRow,
  type SyllabusModule,
} from "@/lib/dal/course"
import { CHECKPOINT_STATUS_DOT, LESSON_STATUS_DOT } from "@/lib/engine/labels"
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
        {/* What the course leaves out, and any policy note, in one line
            (WF-C1.2). */}
        <p data-slot="out-of-scope" className="text-sm text-muted-foreground">
          <Content tree={view.outOfScope} ctx={ctx} />
          {view.policyNote && (
            <>
              {" "}
              <Content tree={view.policyNote} ctx={ctx} />
            </>
          )}
        </p>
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
          className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2"
        >
          {m.checkpoint.build ? (
            <>
              <RowHead>
                <RowTitle
                  build={m.checkpoint.build}
                  className="text-sm font-medium"
                >
                  Checkpoint {m.checkpoint.number}
                </RowTitle>
                <PartState
                  build={m.checkpoint.build}
                  name={`Checkpoint ${m.checkpoint.number}`}
                />
              </RowHead>
              <RowRetry
                build={m.checkpoint.build}
                courseId={courseId}
                kind="checkpoint"
                id={m.moduleId}
                name={`Checkpoint ${m.checkpoint.number}`}
              />
            </>
          ) : (
            <>
              <RowTitle build={null} className="text-sm font-medium">
                Checkpoint {m.checkpoint.number}
              </RowTitle>
              <StatusDot shape={CHECKPOINT_STATUS_DOT[m.checkpoint.status]}>
                {m.checkpoint.label}
              </StatusDot>
            </>
          )}
          {m.checkpoint.build?.offer ? (
            <PartMenu
              courseId={courseId}
              kind="checkpoint"
              id={m.moduleId}
              name={`Checkpoint ${m.checkpoint.number}`}
              offer={m.checkpoint.build.offer}
              skipHint={false}
            />
          ) : (
            // Lines the status up with the lesson rows' menus.
            <span aria-hidden className="w-11 md:w-8" />
          )}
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
  return (
    <li
      data-slot="lesson-row"
      data-status={l.status}
      className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1"
    >
      {l.build ? (
        <>
          <RowHead>
            <RowTitle
              build={l.build}
              className="text-sm"
              reread={rereadOf(l, courseId)}
            >
              {l.number}. {l.title}
            </RowTitle>
            <PartState build={l.build} name={`Lesson ${l.number}`} />
          </RowHead>
          <RowRetry
            build={l.build}
            courseId={courseId}
            kind="lesson"
            id={l.lessonId}
            name={`Lesson ${l.number}`}
          />
        </>
      ) : (
        <>
          <RowTitle
            build={null}
            className="text-sm"
            reread={rereadOf(l, courseId)}
          >
            {l.number}. {l.title}
          </RowTitle>
          <StatusDot shape={LESSON_STATUS_DOT[l.status]}>
            {l.statusLabel}
          </StatusDot>
        </>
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
      ) : l.mastery ? (
        <MasteryDisclosure lessonNumber={l.number}>
          <ul
            aria-label={`Mastery, Lesson ${l.number}`}
            className="flex flex-col gap-2 pt-1 pb-2 pl-6"
          >
            {l.mastery.map((k) => (
              <li
                key={k.conceptId}
                className="flex flex-col gap-1 text-sm md:flex-row md:items-center md:justify-between md:gap-4"
              >
                <span className="text-muted-foreground">{k.statement}</span>
                <MasteryMeter mastery={k.mastery} className="shrink-0" />
              </li>
            ))}
          </ul>
        </MasteryDisclosure>
      ) : l.menu ? (
        <SyllabusMenu
          courseId={courseId}
          lessonId={l.lessonId}
          number={l.number}
          title={l.title}
          offer={l.menu}
        />
      ) : (
        <span aria-hidden className="w-11 md:w-8" />
      )}
    </li>
  )
}

/**
 * A row's name and build status. On a phone the status sits under the name,
 * so the name keeps the row's width and the actions stay to the right of
 * both lines (v1.2 WF-I2); from `md` they share one line.
 */
function RowHead({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 md:flex-row md:items-center md:gap-3">
      {children}
    </div>
  )
}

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
        brief={{ courseId, lesson: l.reread.lesson, guessPicks: {} }}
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
  children,
}: {
  build: PartRow | null
  className: string
  reread?: ReturnType<typeof rereadOf>
  children: React.ReactNode
}) {
  const all = cn("min-w-0 flex-1", className)
  if (reread && !(build && isActive(build)))
    return (
      <RereadTitle
        lesson={reread.lesson}
        brief={reread.brief}
        className={cn(
          all,
          "flex min-h-11 cursor-pointer items-center text-left focus-ring hover:underline hover:underline-offset-4 md:min-h-8"
        )}
      >
        <span>{children}</span>
      </RereadTitle>
    )
  return build && isActive(build) ? (
    <Link
      href={`/builds/${build.buildId}`}
      className={cn(all, "flex min-h-11 items-center focus-ring md:min-h-8")}
    >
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
          reason={build.reason}
          buildId={build.buildId!}
        />
      )}
    </span>
  )
}
