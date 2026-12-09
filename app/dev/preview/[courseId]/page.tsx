import "katex/dist/katex.min.css"

import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { renderContent, type ContentContext } from "@/components/plato/content"
import { BeyondLesson, LessonBrief } from "@/components/plato/lesson-brief"
import type { ExerciseItem } from "@/components/plato/player/exercise"
import { GuessUnit } from "@/components/plato/player/lesson-steps"
import { requireLearner } from "@/lib/auth/learner"
import { grantedCourseDir } from "@/lib/builds/preview"
import {
  ContentError,
  getCourse,
  loadCourseDir,
  type LoadedCourse,
} from "@/lib/content/load"
import type { Exercise } from "@/lib/content/schema"
import {
  getRenderedLesson,
  renderCheckpointExercises,
  renderLesson,
  type RenderedExercise,
  type RenderedLesson,
  type RenderedOptions,
} from "@/lib/content/render"
import { testHooksEnabled } from "@/lib/test-hooks"

import { PreviewExercise, PreviewRecall, PreviewRuntime } from "./preview-items"

export const metadata: Metadata = { title: "Display check preview" }

/**
 * The display check's preview route (§11.4), test hooks only. It renders a
 * course, published or draft, with the real screen components and fixed,
 * fake learner state, in the player's column:
 *
 * - every guess as the Guess step shows it, before a pick;
 * - every brief, with each guess revealed with its first option picked;
 * - every exercise, answered (wrong where it can be), with its feedback and
 *   explanation open;
 * - every recall prompt, with its answer shown.
 *
 * Each item is a `[data-display-item]` the check measures. It reads no
 * learner data and records nothing, but course content is the learner's to
 * see, so it is gated like every page.
 *
 * With `?grant=`, it shows the build draft the app's display check granted
 * (`lib/builds/preview.ts`), read afresh for each check. Without one, it
 * shows the catalog's courses and drafts, with test hooks only.
 */
export default async function PreviewPage(
  props: PageProps<"/dev/preview/[courseId]">
) {
  await requireLearner()
  const { courseId } = await props.params
  const { grant } = await props.searchParams
  const preview = previewCourse(
    courseId,
    typeof grant === "string" ? grant : undefined
  )
  if (!preview) notFound()
  const { course, renderedLesson } = preview
  const ctx: ContentContext = { courseId, surface: "player" }

  return (
    <PreviewRuntime>
      <main
        data-slot="player-main"
        data-display-course={courseId}
        className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6"
      >
        {course.lessons.map(({ lesson }, n) => {
          const rendered = renderedLesson(lesson.id)
          if (!rendered) throw new Error(`No lesson ${courseId}:${lesson.id}`)
          const number = n + 1
          const guessPicks = Object.fromEntries(
            lesson.guesses.map((g) => [g.id, g.options[0]!.id])
          )
          const guesses = lesson.guesses.map((g) => ({
            id: g.id,
            prompt: renderContent(rendered.guesses[g.id]!.prompt, ctx),
            options: g.options.map((o) => ({
              id: o.id,
              text: renderContent(rendered.guesses[g.id]!.options[o.id]!, ctx),
            })),
          }))
          return (
            <section
              key={lesson.id}
              aria-label={`Lesson ${number}`}
              className="flex flex-col gap-6"
            >
              {guesses.map((g, i) => (
                <Item
                  key={g.id}
                  id={`${lesson.id}/guess/${g.id}`}
                  label={`Lesson ${number} guess ${g.id}`}
                >
                  {/* Its own runtime: a unit reports its lesson position
                      there, and the player only ever mounts one. */}
                  <PreviewRuntime>
                    <GuessUnit
                      lessonId={lesson.id}
                      pickingUp={false}
                      guesses={guesses}
                      index={i}
                    />
                  </PreviewRuntime>
                </Item>
              ))}
              <Item id={`${lesson.id}/brief`} label={`Lesson ${number} brief`}>
                <LessonBrief
                  brief={{ courseId, lesson: rendered, guessPicks }}
                />
                <BeyondLesson
                  courseId={courseId}
                  beyond={{
                    simplified: lesson.beyond.simplified.map((e) => ({
                      id: e.id,
                      text: rendered.simplified[e.id]!,
                      links: e.links,
                    })),
                    notCovered: lesson.beyond.notCovered,
                  }}
                />
              </Item>
              {lesson.exercises.map((exercise) => (
                <Item
                  key={exercise.id}
                  id={`${lesson.id}/exercise/${exercise.id}`}
                  label={`Lesson ${number} exercise ${exercise.id}`}
                >
                  <PreviewExercise
                    item={exerciseItem(
                      ctx,
                      exercise,
                      rendered.exercises[exercise.id]!,
                      lesson.id
                    )}
                  />
                </Item>
              ))}
              {lesson.concepts.flatMap((concept) =>
                (rendered.concepts[concept.id] ?? []).map((p, i) => (
                  <Item
                    key={`${concept.id}/${i}`}
                    id={`${lesson.id}/recall/${concept.id}/${i + 1}`}
                    label={`Lesson ${number} recall prompt ${concept.id} #${i + 1}`}
                  >
                    <PreviewRecall
                      prompt={renderContent(p.prompt, ctx)}
                      answer={renderContent(p.answer, ctx)}
                    />
                  </Item>
                ))
              )}
            </section>
          )
        })}
        {/* An in-app course's checkpoints are in no lesson (v1.2 D4). The
            prefix keeps their items apart from any lesson's. */}
        {course.course.lessonOutlines &&
          [...course.checkpoints].map(([moduleId, exercises]) => {
            const rendered = renderCheckpointExercises(course, moduleId)
            return (
              <section
                key={moduleId}
                aria-label={`Checkpoint of ${moduleId}`}
                className="flex flex-col gap-6"
              >
                {exercises.map((exercise) => (
                  <Item
                    key={exercise.id}
                    id={`checkpoint:${moduleId}/exercise/${exercise.id}`}
                    label={`Checkpoint exercise ${exercise.id}`}
                  >
                    <PreviewExercise
                      item={exerciseItem(
                        ctx,
                        exercise,
                        rendered[exercise.id]!,
                        rendered[exercise.id]!.lessonId
                      )}
                    />
                  </Item>
                ))}
              </section>
            )
          })}
      </main>
    </PreviewRuntime>
  )
}

/** An exercise as the player shows it, rendered with lesson `lessonId`. */
function exerciseItem(
  ctx: ContentContext,
  exercise: Exercise,
  r: RenderedExercise,
  lessonId: string
): ExerciseItem {
  const options = (o: RenderedOptions | undefined) =>
    o &&
    Object.fromEntries(
      Object.entries(o).map(([id, t]) => [id, renderContent(t, ctx)])
    )
  return {
    exercise,
    nodes: {
      prompt: renderContent(r.prompt, ctx),
      explanation: renderContent(r.explanation, ctx),
      scenario: r.scenario && renderContent(r.scenario, ctx),
      options: options(r.options),
      sentences: options(r.sentences),
      fixes: options(r.fixes),
    },
    briefKey: lessonId,
    draftKey:
      exercise.type === "short"
        ? `display-check:${ctx.courseId}:${exercise.id}`
        : undefined,
  }
}

function previewCourse(
  courseId: string,
  grant: string | undefined
): {
  course: LoadedCourse
  renderedLesson: (lessonId: string) => RenderedLesson | null
} | null {
  const granted = grantedCourseDir(grant, courseId)
  if (granted) {
    // Read afresh for each check, and once per check: the draft changes
    // between fixes, not while it is checked.
    let course: LoadedCourse
    try {
      course = granted.memo("course", () =>
        loadCourseDir(granted.dir, null, granted.root, "built")
      )
    } catch (error) {
      if (error instanceof ContentError) return null
      throw error
    }
    return {
      course,
      renderedLesson: (lessonId) =>
        course.lessonsById.has(lessonId)
          ? granted.memo(`lesson\0${lessonId}`, () =>
              renderLesson(course, lessonId)
            )
          : null,
    }
  }
  if (!testHooksEnabled()) return null
  const course = getCourse(courseId, { includeDrafts: true })
  return (
    course && {
      course,
      renderedLesson: (lessonId) =>
        getRenderedLesson(courseId, lessonId, { includeDrafts: true }),
    }
  )
}

function Item({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: React.ReactNode
}) {
  return (
    <article
      data-display-item={id}
      data-display-label={label}
      className="flex flex-col gap-6 border-b pb-6"
    >
      {children}
    </article>
  )
}
