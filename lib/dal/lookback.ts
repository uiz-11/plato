import "server-only"

// The look-back list (v1.3 T002; plan: Look-back; D6–D14): what a session has
// finished, in order, for the player to walk back through. Read-only: no
// event, no write.

import type { Root as HastRoot } from "hast"
import { and, asc, eq, sql } from "drizzle-orm"

import { requireLearner } from "@/lib/auth/learner"
import { getRenderedCheckpoint } from "@/lib/content/render"
import { getDb } from "@/lib/db/client"
import { answerNote, attempt, guessAnswer } from "@/lib/db/schema"
import type { ItemAnswer } from "@/lib/engine/player"
import { checkpointItemLabel, moduleLessonsLabel } from "@/lib/engine/labels"
import { syllabusLessons } from "@/lib/engine/status"
import type {
  Confidence,
  Grade,
  LessonPosition,
  SelfMark,
} from "@/lib/engine/types"

import { briefCorrections } from "./corrections"
import { DalError } from "./errors"
import {
  loadCourseState,
  readLessonRow,
  type Conn,
  type CourseState,
} from "./load"
import {
  briefKey,
  exerciseItem,
  lessonOf,
  lessonTeaching,
  lessonWithExercise,
  readSession,
  renderedLesson,
  reviewItemView,
  reviewQueueOf,
  type BriefView,
  type ExerciseItemView,
  type ReviewItemView,
} from "./player"

/** An answer as stored (FR-002), for the screen to show without grading it. */
export interface LookBackAnswer {
  attemptId: string
  answeredAt: number
  isRetry: boolean
  /** What the learner gave; null for a stored answer of an unknown shape. */
  answer: ItemAnswer | null
  /** The text typed before a review's answer was revealed (T001 D3). */
  typed: string | null
  grade: Grade | null
  correct: boolean | null
  confidence: Confidence | null
  selfMark: SelfMark | null
}

export type LookBackItem =
  | ({
      kind: "review"
      review: ReviewItemView
      /** 0-based place in the session's queue, and the queue's length. */
      index: number
      total: number
    } & LookBackAnswer)
  | {
      kind: "warmup"
      courseId: string
      lessonId: string
      conceptId: string
      prompt: HastRoot
      answer: HastRoot
      typed: string | null
      attemptId: string
      answeredAt: number
    }
  | {
      kind: "guess"
      courseId: string
      lessonId: string
      guessId: string
      prompt: HastRoot
      options: Record<string, HastRoot>
      correct: string
      why: HastRoot
      picked: string
    }
  | {
      kind: "read"
      courseId: string
      lessonId: string
      briefKey: string
      /** The learner's guesses, guess id → option id, revealed on the brief. */
      guessPicks: Record<string, string>
    }
  | {
      kind: "recall-notes"
      courseId: string
      lessonId: string
      text: string
      ticked: string[]
      concepts: { id: string; statement: string }[]
    }
  | ({
      kind: "recall-exercise"
      courseId: string
      lessonId: string
      item: ExerciseItemView
    } & LookBackAnswer)
  | {
      kind: "answers-note"
      courseId: string
      lessonId: string
      keyQuestionId: string
      keyQuestion: string
      text: string
    }
  | ({
      kind: "checkpoint-exercise"
      courseId: string
      moduleId: string
      /** The live heading's words: "4 of 10 · Lessons 1–3", a retry "Retry · …". */
      label: string
      item: ExerciseItemView
    } & LookBackAnswer)

export interface LookBackView {
  items: LookBackItem[]
  /** The briefs the items point to by `briefKey`, without the learner's guesses. */
  briefs: Record<string, BriefView>
}

type AttemptRow = typeof attempt.$inferSelect

/** The order of the lesson steps, for "the learner is past this step". */
const STEP_RANK = {
  warmup: 0,
  guess: 1,
  read: 2,
  recall: 3,
  answers: 4,
  done: 5,
} as const

const pastRead = (p: LessonPosition | null) =>
  p !== null && STEP_RANK[p.step] > STEP_RANK.read

function answerOf(a: AttemptRow): LookBackAnswer {
  const response = (a.response as ItemAnswer | null) ?? null
  return {
    attemptId: a.id,
    answeredAt: a.answeredAt,
    isRetry: a.isRetry,
    answer: response,
    typed: response?.kind === "rating" ? (response.typed ?? null) : null,
    grade: a.grade,
    correct: a.correct,
    confidence: a.confidence,
    selfMark: a.selfMark,
  }
}

/**
 * `build()`, or null when content the answer points to is gone: a course
 * rebuilt or edited after the answer. One such item must not take the whole
 * list down, so it is left out (T002 review).
 */
function ifContentKnown<T>(build: () => T): T | null {
  try {
    return build()
  } catch {
    return null
  }
}

/**
 * The session's attempts of one context, in the order they were answered.
 * `answered_at` can tie (two answers in one millisecond), so `rowid`, the
 * insertion order, breaks it (D13).
 */
function attemptsOf(db: Conn, sessionId: string | null, courseId: string) {
  return (context: AttemptRow["context"]) =>
    db
      .select()
      .from(attempt)
      .where(
        and(
          eq(attempt.context, context),
          eq(attempt.courseId, courseId),
          sessionId === null ? undefined : eq(attempt.sessionId, sessionId)
        )
      )
      .orderBy(asc(attempt.answeredAt), asc(sql`${attempt}.rowid`))
      .all()
}

/**
 * Reads the look-back list of a session (D6): its reviews, then each lesson
 * it worked on in syllabus order, then its checkpoint. Only finished items.
 */
export async function readLookBack(sessionId: string): Promise<LookBackView> {
  await requireLearner()
  const db = getDb()
  const row = readSession(db, sessionId)
  if (!row) throw new DalError("unknown_session", `No session ${sessionId}`)
  return buildLookBack(db, row)
}

/** The list for a loaded session row (D6); the player page counts it too. */
export function buildLookBack(
  db: Conn,
  row: NonNullable<ReturnType<typeof readSession>>
): LookBackView {
  const briefs: Record<string, BriefView> = {}
  const items: LookBackItem[] = []

  // Reviews (D9): the i-th answer is the queue's i-th item.
  const queue = reviewQueueOf(row) ?? []
  const courses = new Map<string, CourseState | null>()
  const course = (id: string) => {
    if (!courses.has(id)) courses.set(id, loadCourseState(db, id))
    return courses.get(id) ?? null
  }
  const reviewAttempts = db
    .select()
    .from(attempt)
    .where(and(eq(attempt.sessionId, row.id), eq(attempt.context, "review")))
    .orderBy(asc(attempt.answeredAt), asc(sql`${attempt}.rowid`))
    .all()
  reviewAttempts.slice(0, queue.length).forEach((a, i) => {
    const item = queue[i]
    // The pairing is by order; a stored answer that is not to this item's
    // concept (or exercise) is never shown under its question.
    const version = item.version
    if (
      a.conceptId !== item.conceptId ||
      (version.kind === "exercise" && a.exerciseId !== version.exerciseId)
    )
      return
    const review = ifContentKnown(() =>
      reviewItemView(course(item.courseId), item, briefs)
    )
    if (review)
      items.push({
        kind: "review",
        review,
        index: i,
        total: queue.length,
        ...answerOf(a),
      })
  })

  const cp = row.courseId ? course(row.courseId) : null
  if (cp) {
    lessonItems(db, cp, row.id, items, briefs)
    checkpointItems(db, cp, row, items, briefs)
  }
  return { items, briefs }
}

function lessonItems(
  db: Conn,
  cp: CourseState,
  sessionId: string,
  items: LookBackItem[],
  briefs: Record<string, BriefView>
) {
  const courseId = cp.course.id
  const attemptsIn = attemptsOf(db, null, courseId)
  const warmups = attemptsIn("warmup")
  const recalls = attemptsIn("recall")
  const picks = db
    .select()
    .from(guessAnswer)
    .where(eq(guessAnswer.courseId, courseId))
    .all()
  const notes = db
    .select()
    .from(answerNote)
    .where(eq(answerNote.courseId, courseId))
    .orderBy(asc(answerNote.createdAt), asc(answerNote.id))
    .all()

  // D7: the lessons this session entered, skipped ones left out (D14).
  for (const lessonId of syllabusLessons(cp.course)) {
    const progress = cp.lessons.get(lessonId)
    if (!progress || progress.skipped || progress.lastSessionId !== sessionId)
      continue
    const { lesson } = lessonOf(cp, lessonId)
    const rendered = renderedLesson(courseId, lessonId)
    const key = briefKey(courseId, lessonId)
    const brief = () => {
      briefs[key] ??= {
        courseId,
        lesson: rendered,
        guessPicks: {},
        ...briefCorrections(courseId, lessonId),
      }
    }

    // D8: warm-up, guesses, Read, Recall notes, Recall exercises, Answers.
    // A warm-up starts again in each session that enters the lesson at it
    // (v1.3 D37): only the last session that answered one is its warm-up.
    const lessonWarmups = warmups.filter(
      (w) => (w.response as { lesson?: string })?.lesson === lessonId
    )
    const lastRun = lessonWarmups.reduce<(typeof lessonWarmups)[number] | null>(
      (last, w) => (!last || w.answeredAt >= last.answeredAt ? w : last),
      null
    )?.sessionId
    for (const a of lessonWarmups
      .filter((w) => w.sessionId === lastRun)
      .sort(
        (x, y) =>
          ((x.response as { prompt: number }).prompt ?? 0) -
          ((y.response as { prompt: number }).prompt ?? 0)
      )) {
      const conceptId = a.conceptId
      if (!conceptId) continue
      // A warm-up asks the first prompt of its concept.
      const prompt = ifContentKnown(
        () =>
          renderedLesson(courseId, lessonTeaching(cp, conceptId).lesson.id)
            .concepts[conceptId]?.[0]
      )
      if (!prompt) continue
      items.push({
        kind: "warmup",
        courseId,
        lessonId,
        conceptId,
        ...prompt,
        typed: (a.response as { typed?: string }).typed ?? null,
        attemptId: a.id,
        answeredAt: a.answeredAt,
      })
    }

    const picked = new Map(
      picks
        .filter((p) => p.lessonId === lessonId)
        .map((p) => [p.guessId, p.optionId])
    )
    for (const g of lesson.guesses) {
      const optionId = picked.get(g.id)
      const r = rendered.guesses[g.id]
      if (!optionId || !r) continue
      items.push({
        kind: "guess",
        courseId,
        lessonId,
        guessId: g.id,
        picked: optionId,
        ...r,
      })
    }

    if (pastRead(progress.position)) {
      brief()
      items.push({
        kind: "read",
        courseId,
        lessonId,
        briefKey: key,
        guessPicks: Object.fromEntries(picked),
      })
    }

    if (progress.recallTicked !== null)
      items.push({
        kind: "recall-notes",
        courseId,
        lessonId,
        text: progress.recallText ?? "",
        ticked: progress.recallTicked,
        concepts: lesson.concepts.map((c) => ({
          id: c.id,
          statement: c.statement,
        })),
      })

    const own = new Set(lesson.exercises.map((e) => e.id))
    for (const a of recalls) {
      const exercise = a.exerciseId
        ? lesson.exercises.find((e) => e.id === a.exerciseId)
        : undefined
      if (!exercise || !own.has(exercise.id)) continue
      const item = exerciseItem(rendered, exercise)
      brief()
      items.push({
        kind: "recall-exercise",
        courseId,
        lessonId,
        item,
        ...answerOf(a),
      })
    }

    for (const qid of lesson.keyQuestions) {
      const q = cp.course.keyQuestions.find((k) => k.id === qid)
      for (const n of notes.filter(
        (n) => n.lessonId === lessonId && n.keyQuestionId === qid
      ))
        items.push({
          kind: "answers-note",
          courseId,
          lessonId,
          keyQuestionId: qid,
          keyQuestion: q?.text ?? "",
          text: n.text,
        })
    }
  }
}

/** D10: the checkpoint answers of every module the session touched. */
function checkpointItems(
  db: Conn,
  cp: CourseState,
  row: NonNullable<ReturnType<typeof readSession>>,
  items: LookBackItem[],
  briefs: Record<string, BriefView>
) {
  const courseId = cp.course.id
  const mine = attemptsOf(db, row.id, courseId)("checkpoint")
  const touched = new Set<string>()
  if (row.position.unit === "checkpoint") touched.add(row.position.moduleId)
  for (const a of mine)
    for (const m of cp.course.modules)
      if (a.exerciseId && m.checkpoint.includes(a.exerciseId)) touched.add(m.id)
  if (touched.size === 0) return
  const all = attemptsOf(db, null, courseId)("checkpoint")
  for (const mod of cp.course.modules) {
    if (!touched.has(mod.id)) continue
    const own = cp.course.lessonOutlines
      ? getRenderedCheckpoint(courseId, mod.id)
      : null
    const lessons = moduleLessonsLabel(cp.course, mod.id)
    // Distinct exercises answered so far, from every session, as the live count.
    const answered = new Set<string>()
    for (const a of all) {
      if (!a.exerciseId || !mod.checkpoint.includes(a.exerciseId)) continue
      const exerciseId = a.exerciseId
      const label = checkpointItemLabel({
        answeredBefore: answered.size,
        total: mod.checkpoint.length,
        isRetry: a.isRetry,
        lessons,
      })
      if (!a.isRetry) answered.add(exerciseId)
      const found = ifContentKnown(() => {
        const { loaded, exercise } = lessonWithExercise(cp, exerciseId)
        const rendered = renderedLesson(courseId, loaded.lesson.id)
        return { rendered, item: exerciseItem(rendered, exercise, own) }
      })
      if (!found) continue
      const { rendered, item } = found
      briefs[item.briefKey] ??= {
        courseId,
        lesson: rendered,
        guessPicks: {},
        ...briefCorrections(courseId, rendered.lessonId),
      }
      items.push({
        kind: "checkpoint-exercise",
        courseId,
        moduleId: mod.id,
        label,
        item,
        ...answerOf(a),
      })
    }
  }
}

/**
 * What the loaded screen offers a look-back: how many items **Previous**
 * could reach, the list without the item the live screen itself shows
 * answered (`answered` is the position's attempt id; v1.3 D41), and the
 * lesson steps that have an item, as `lessonId|step`, for the steps row (D45).
 */
export async function summarizeLookBack(
  sessionId: string,
  answered: string | undefined
): Promise<{ count: number; steps: string[] }> {
  const { items } = await readLookBack(sessionId)
  const before = items.filter(
    (i) => !("attemptId" in i) || i.attemptId !== answered
  )
  const stepOf = (i: LookBackItem) =>
    i.kind === "warmup"
      ? "warmup"
      : i.kind === "guess"
        ? "guess"
        : i.kind === "read"
          ? "read"
          : i.kind === "recall-notes" || i.kind === "recall-exercise"
            ? "recall"
            : i.kind === "answers-note"
              ? "answers"
              : null
  const steps = new Set<string>()
  for (const i of before) {
    const step = stepOf(i)
    if (step && "lessonId" in i) steps.add(`${i.lessonId}|${step}`)
  }
  return { count: before.length, steps: [...steps] }
}

/**
 * The position a client's next event is checked against, for **Back to …**
 * to compare with its own (v1.3 D39).
 */
export async function readExpected(sessionId: string) {
  await requireLearner()
  const db = getDb()
  const row = readSession(db, sessionId)
  if (!row) throw new DalError("unknown_session", `No session ${sessionId}`)
  const lesson =
    row.position.unit === "lesson" && row.courseId
      ? (readLessonRow(db, {
          courseId: row.courseId,
          lessonId: row.position.lessonId,
        })?.position ?? null)
      : null
  return { session: row.position, lesson }
}
