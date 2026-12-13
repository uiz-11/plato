import "server-only"

import type { Root as HastRoot } from "hast"
import { asc, eq } from "drizzle-orm"
import { notFound } from "next/navigation"
import { cache } from "react"

import { ACTIVE_BUILD_STATES } from "@/lib/builder/types"
import { requireLearner } from "@/lib/auth/learner"
import { today } from "@/lib/clock"
import {
  getRenderedCourse,
  getRenderedLesson,
  type RenderedLesson,
} from "@/lib/content/render"
import type { CourseDeletion } from "@/lib/courses/delete-copy"
import { getDb } from "@/lib/db/client"
import { answerNote, conceptSchedule } from "@/lib/db/schema"
import type { BuildBlock } from "@/lib/chatgpt/state"
import {
  buildBlockLine,
  lessonRangeLabel,
  UNBUILT_STATUS_WORD,
  type UnbuiltStatus,
  checkpointRowLabel,
  completedLabel,
  COURSE_STATUS_LABEL,
  mainButtonLabel,
  plural,
  syllabusLessonLabel,
  targetLabel,
  unbuiltLine,
  waitsForConnection,
} from "@/lib/engine/labels"
import {
  mastery,
  MASTERY_DOTS,
  MASTERY_LABEL,
  type Mastery,
} from "@/lib/engine/mastery"
import {
  checkpointNumber,
  checkpointStatus,
  completedCount,
  courseStatus,
  lessonNumber,
  moduleById,
  nextTarget,
  statusOf,
  targetStatus,
  type PartStatus,
  type CheckpointStatus,
  type CourseStatus,
  type LessonStatus,
} from "@/lib/engine/status"

import { readBuildBlock } from "./chatgpt"
import { briefCorrections } from "./corrections"
import type { BriefView } from "./player"
import { courseDeletion } from "./delete-view"
import {
  isPartial,
  loadCourseState,
  readRequestBuilds,
  type CourseState,
} from "./load"

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] // prettier-ignore

/** `YYYY-MM` → "Nov 2026" (WF-C1). */
export function formatAsOf(asOf: string): string {
  const [y, m] = asOf.split("-")
  return `${MONTHS[Number(m) - 1]} ${y}`
}

/** The course, or a 404 for an unknown id (§8.1). */
async function courseOr404(courseId: string): Promise<CourseState> {
  await requireLearner()
  const c = loadCourseState(getDb(), courseId)
  if (!c) notFound()
  return c
}

// --- Header (WF-C1) ---------------------------------------------------------

export interface CourseHeaderView {
  courseId: string
  title: string
  coverLabel: string
  status: CourseStatus
  /** "in progress" or "complete", lowercase as in WF-C1; null for *Ready*. */
  badge: string | null
  /** "{n} lessons · {length} · as of {Mon YYYY}" */
  meta: string
  /**
   * The main button (§7.6): it starts a `standard` session on this course.
   * Null for a *Complete* course, or one with nothing left to target.
   */
  mainButton: { label: string } | null
  /**
   * In place of the main button, the next target when it is not built: its
   * build status, or why ChatGPT cannot build it (v1.2 FR-003, D31).
   */
  unbuilt: {
    /** "Lesson 1 is building", "Lesson 1 wasn't built". */
    line: string
    state: RowState
    /** The build page that explains the status. */
    buildId: string | null
    /** **Try again**, when it wasn't built and ChatGPT can build. */
    retry: { kind: "lesson" | "checkpoint"; id: string; label: string } | null
  } | null
  /**
   * **Delete course…** and what its dialog lists (v1.4 D49, D50); null for a
   * course the app did not build.
   */
  deletion: CourseDeletion | null
  /** Why the rest of the course can't be built, once per course (FR-003). */
  connection: {
    title: string
    detail: string
    /** Settings can fix it; a usage limit only needs time. */
    settings: boolean
  } | null
}

/** An unbuilt part's build status, or that it waits for ChatGPT (WF-A). */
export type RowState = UnbuiltStatus | "waiting"

export interface PartRow {
  state: RowState
  label: string
  /** The part's build, when it has one. */
  buildId: string | null
  /** Why it wasn't built. */
  reason: string | null
  /**
   * *Build lesson* or *Build checkpoint* is offered (FR-003, D44(c)): the
   * part is *Planned*, ChatGPT can build, and a checkpoint's lessons are
   * built. `after` is how many other builds run first.
   */
  offer: { after: number } | null
  /** **Try again** is offered: it wasn't built and ChatGPT can build. */
  retry: boolean
}

/**
 * Memoized per request: the layout and its `generateMetadata` both need it.
 */
export const getCourseHeader = cache(async function getCourseHeader(
  courseId: string
): Promise<CourseHeaderView> {
  const c = await courseOr404(courseId)
  const status = courseStatus(c)
  const next = nextTarget(c)
  const label = mainButtonLabel(c, status, next?.built === false ? null : next)
  return {
    courseId,
    title: c.course.title,
    coverLabel: c.course.coverLabel,
    status,
    badge:
      status === "ready" ? null : COURSE_STATUS_LABEL[status].toLowerCase(),
    meta: [
      plural(c.loaded.lessonCount, "lesson"),
      c.loaded.lengthLabel,
      `as of ${formatAsOf(c.course.asOf)}`,
    ].join(" · "),
    mainButton: label ? { label } : null,
    unbuilt: next?.built === false ? unbuiltHeader(c, next) : null,
    connection: connectionNotice(c),
    deletion: courseDeletion(getDb(), c.loaded),
  }
})

function unbuiltHeader(
  c: CourseState,
  next: Parameters<typeof targetStatus>[1]
): CourseHeaderView["unbuilt"] {
  const s = targetStatus(c, next, readRequestBuilds(getDb()))
  if (s.status === "built") return null
  // Only a _Planned_ part waits for the connection; one with a build keeps its
  // status and build page (FR-003).
  const waits = waitsForConnection(s.status) && readBuildBlock() !== null
  const name = targetLabel(c, next)
  return {
    line: waits
      ? `${name} is waiting for ChatGPT`
      : unbuiltLine(name, s.status),
    state: waits ? "waiting" : s.status,
    buildId: !waits && "buildId" in s ? s.buildId : null,
    retry:
      s.status === "not_built" && readBuildBlock() === null
        ? next.kind === "lesson"
          ? { kind: "lesson", id: next.lessonId, label: name }
          : { kind: "checkpoint", id: next.moduleId, label: name }
        : null,
  }
}

function connectionNotice(c: CourseState): CourseHeaderView["connection"] {
  if (!isPartial(c)) return null
  const block = readBuildBlock()
  if (!block) return null
  const lessons = c.loaded.outline
    .filter((l) => !c.loaded.lessonsById.has(l.id))
    .map((l) => lessonNumber(c.course, l.id))
  const checkpoints = c.course.modules
    .filter((m) => !c.loaded.checkpoints.has(m.id))
    .map((m) => checkpointNumber(c.course, m.id))
  const parts = [
    lessons.length > 0 && lessonRangeLabel(lessons),
    checkpoints.length === 1 && `Checkpoint ${checkpoints[0]}`,
    checkpoints.length > 1 && `${checkpoints.length} checkpoints`,
  ].filter(Boolean)
  const until =
    block === "usage_limit"
      ? "then"
      : block === "not_eligible"
        ? "you switch accounts"
        : "you do"
  return {
    title: buildBlockLine(block, "this course"),
    detail: `${parts.join(" and ")} can't be built until ${until}. Built lessons still work.`,
    settings: block !== "usage_limit",
  }
}

/** A part's row in *Syllabus*; null once it is built (FR-011). */
function partRow(
  s: PartStatus,
  block: BuildBlock | null,
  /** What its build needs first is built, and the builds ahead of it. */
  ready: { ok: boolean; after: number }
): PartRow | null {
  if (s.status === "built") return null
  // Nothing queues while ChatGPT can't build, so say what *Planned* waits for.
  const state = s.status === "planned" && block ? "waiting" : s.status
  const word =
    state === "waiting" ? "waiting for ChatGPT" : UNBUILT_STATUS_WORD[state]
  return {
    state,
    label: word[0].toUpperCase() + word.slice(1),
    buildId: "buildId" in s ? s.buildId : null,
    reason: s.status === "not_built" ? s.reason : null,
    offer: state === "planned" && ready.ok ? { after: ready.after } : null,
    retry: s.status === "not_built" && block === null,
  }
}

// --- Syllabus (WF-C1) -------------------------------------------------------

export interface ConceptMastery {
  conceptId: string
  statement: string
  mastery: Mastery
  label: string
  /** Filled dots out of four. */
  dots: number
}

export interface SyllabusLesson {
  lessonId: string
  number: number
  title: string
  status: LessonStatus
  /** "Completed", "In progress · at Recall", … */
  statusLabel: string
  /** The concepts' mastery, for a *Completed* lesson's disclosure. */
  mastery: ConceptMastery[] | null
  /** What the ⋯ menu offers (§9.4). */
  menu: "skip" | "unskip" | null
  /** An unbuilt lesson's build status, shown instead of its learning one. */
  build: PartRow | null
  /**
   * A *Completed* lesson's brief and reading time, to reread (v1.3 FR-014,
   * D15), with the lesson's corrections for the brief to draw (v1.5 T003).
   */
  reread:
    | ({ lesson: RenderedLesson; readMinutes: number } & Pick<
        BriefView,
        "markdown" | "corrections"
      >)
    | null
  /**
   * How many corrections the lesson has (v1.5 D27): shown as a mark on a
   * *Completed* lesson, so 0 for any other.
   */
  corrections: number
}

export interface SyllabusModule {
  moduleId: string
  title: string
  lessons: SyllabusLesson[]
  checkpoint: {
    number: number
    status: CheckpointStatus
    /** "Locked · complete Lesson 3", "Open", … */
    label: string
    build: PartRow | null
  }
}

export interface SyllabusView {
  /** Some lesson or checkpoint is not built yet (v1.2). */
  partial: boolean
  /** "{k} of {n} completed" */
  completed: string
  outOfScope: HastRoot
  policyNote: HastRoot | null
  modules: SyllabusModule[]
}

export async function getSyllabusView(courseId: string): Promise<SyllabusView> {
  const c = await courseOr404(courseId)
  const day = today()
  const schedules = new Map(
    getDb()
      .select()
      .from(conceptSchedule)
      .where(eq(conceptSchedule.courseId, courseId))
      .all()
      .map((r) => [r.conceptId, r])
  )
  const rendered = getRenderedCourse(courseId)
  if (!rendered) notFound()
  const { completed, total } = completedCount(c)

  const conceptMastery = (lessonId: string): ConceptMastery[] =>
    c.loaded.lessonsById.get(lessonId)!.lesson.concepts.map((k) => {
      const row = schedules.get(k.id)
      // A completed lesson always has rows (§7.4); none reads as not reviewed.
      const m: Mastery = row ? mastery(row, day) : "not_yet_reviewed"
      return {
        conceptId: k.id,
        statement: k.statement,
        mastery: m,
        label: MASTERY_LABEL[m],
        dots: MASTERY_DOTS[m],
      }
    })

  // v1.3 D15: rendered with the page, from the memoized HAST.
  const reread = (lessonId: string): SyllabusLesson["reread"] => {
    const loaded = c.loaded.lessonsById.get(lessonId)
    const lesson = loaded && getRenderedLesson(courseId, lessonId)
    return loaded && lesson
      ? {
          lesson,
          readMinutes: loaded.readMinutes,
          ...briefCorrections(courseId, lessonId),
        }
      : null
  }

  const partial = isPartial(c)
  const builds = partial ? readRequestBuilds(getDb()) : []
  const block = partial ? readBuildBlock() : null
  const after = builds.filter(
    (b) =>
      b.origin === "app" &&
      (ACTIVE_BUILD_STATES as readonly string[]).includes(b.state)
  ).length
  const build = (target: Parameters<typeof targetStatus>[1]) =>
    partial
      ? partRow(targetStatus(c, target, builds), block, {
          // A checkpoint build needs every lesson of its module (D44(c)).
          ok:
            target.kind === "lesson" ||
            moduleById(c.course, target.moduleId).lessons.every((l) =>
              c.loaded.lessonsById.has(l)
            ),
          after,
        })
      : null

  return {
    partial,
    completed: completedLabel(completed, total),
    outOfScope: rendered.outOfScope,
    policyNote: rendered.policyNote,
    modules: c.course.modules.map((m) => ({
      moduleId: m.id,
      title: m.title,
      lessons: m.lessons.map((id) => {
        const status = statusOf(c, id)
        return {
          build: build({ kind: "lesson", lessonId: id }),
          lessonId: id,
          number: lessonNumber(c.course, id),
          // An unbuilt lesson's title comes from the outline.
          title: c.loaded.outline.find((l) => l.id === id)!.title,
          status,
          statusLabel: syllabusLessonLabel(
            status,
            c.lessons.get(id)?.position ?? null
          ),
          mastery: status === "completed" ? conceptMastery(id) : null,
          reread: status === "completed" ? reread(id) : null,
          corrections:
            status === "completed"
              ? c.loaded.corrections.filter((x) => x.lesson === id).length
              : 0,
          // Only a built lesson can be skipped (lessons.ts refuses others).
          menu: !c.loaded.lessonsById.has(id)
            ? null
            : status === "skipped"
              ? "unskip"
              : status === "completed"
                ? null
                : "skip",
        }
      }),
      checkpoint: {
        number: checkpointNumber(c.course, m.id),
        status: checkpointStatus(c, m.id),
        label: checkpointRowLabel(c, m.id),
        build: build({ kind: "checkpoint", moduleId: m.id }),
      },
    })),
  }
}

// --- Answers (WF-C2) --------------------------------------------------------

export interface AnswerNoteView {
  id: string
  text: string
  lessonId: string | null
  /** "Lesson 2" for a note stuck in a lesson; null when added on this tab. */
  lessonLabel: string | null
  createdAt: number
  updatedAt: number
}

export interface AnswersView {
  keyQuestions: Array<{
    id: string
    text: string
    /** "Lessons 1, 2, 3, 7": the lessons that advance it. */
    lessons: string
    /** Oldest first. */
    notes: AnswerNoteView[]
  }>
}

/** "Lesson 2" or "Lessons 1, 2, 3, 7". */
export function lessonListLabel(numbers: readonly number[]): string {
  if (numbers.length === 0) return ""
  return `${numbers.length === 1 ? "Lesson" : "Lessons"} ${numbers.join(", ")}`
}

export async function getAnswersView(courseId: string): Promise<AnswersView> {
  const c = await courseOr404(courseId)
  const notes = getDb()
    .select()
    .from(answerNote)
    .where(eq(answerNote.courseId, courseId))
    .orderBy(asc(answerNote.createdAt), asc(answerNote.id))
    .all()
  // The outline, unbuilt lessons included (v1.2 FR-013).
  const lessonOrder = c.loaded.outline
  return {
    keyQuestions: c.course.keyQuestions.map((q) => ({
      id: q.id,
      text: q.text,
      lessons: lessonListLabel(
        lessonOrder
          .filter((l) => l.keyQuestions.includes(q.id))
          .map((l) => lessonNumber(c.course, l.id))
      ),
      notes: notes
        .filter((n) => n.keyQuestionId === q.id)
        .map((n) => ({
          id: n.id,
          text: n.text,
          lessonId: n.lessonId,
          lessonLabel:
            n.lessonId && c.loaded.lessonsById.has(n.lessonId)
              ? `Lesson ${lessonNumber(c.course, n.lessonId)}`
              : null,
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
        })),
    })),
  }
}

// --- Sources (WF-C3) --------------------------------------------------------

export interface SourceView {
  id: string
  /** Its position in the course's source list; the row's anchor is `s<n>`. */
  number: number
  anchor: string
  title: string
  publisher: string
  date: string
  url: string
  position: string | null
}

export interface SourcesView {
  /** Grouped by `group`, in first-appearance order. */
  groups: Array<{ group: string; sources: SourceView[] }>
}

export async function getSourcesView(courseId: string): Promise<SourcesView> {
  const c = await courseOr404(courseId)
  const groups = new Map<string, SourceView[]>()
  for (const s of c.course.sources) {
    const number = c.loaded.sourceNumbers.get(s.id)!
    const list = groups.get(s.group) ?? []
    list.push({
      id: s.id,
      number,
      anchor: `s${number}`,
      title: s.title,
      publisher: s.publisher,
      date: s.date,
      url: s.url,
      position: s.position ?? null,
    })
    groups.set(s.group, list)
  }
  return {
    groups: [...groups].map(([group, sources]) => ({ group, sources })),
  }
}
