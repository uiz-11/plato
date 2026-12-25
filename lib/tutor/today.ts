// A subject's block on Today and the bar of its page (v2 plan: Today, the
// subject and Settings; wireframes C; decisions D81, D82, D87). One function
// reads the tables and finds the row; the pages only draw what it returns.

import { and, asc, desc, eq } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import {
  entry,
  lesson,
  point,
  subject,
  type LessonFailure,
} from "@/lib/db/schema"

import type { Words } from "@/lib/words"

import { taughtIn } from "./note"

/** The rows of the wireframes' first C table, from the top. */
export type BlockRow =
  | "talk" // A talk that isn't finished: Continue
  | "usage" // Usage ran out in the lesson: Continue
  | "waiting" // The lesson is waiting: Continue
  | "stopped" // The work after the lesson stopped: Try again
  | "going" // That work is going on: no button
  | "finished" // Every point is taught: Start
  | "ready" // Ready: Start

/** The columns of the second C table: what is left to do. */
export type Left = "both" | "next" | "note"

export interface SubjectBlock {
  subjectId: string
  /** The tutor's name for it, null until named (D70, D87). */
  name: string | null
  /** Notes › shows once the outline is agreed (D87). */
  notes: boolean
  row: BlockRow
  /** The title: the lesson's, the next point's, or one of the table's own. */
  title:
    | { kind: "firstMeeting" | "whatsNext" | "finished" }
    | { kind: "lesson"; text: string }
  /** For `stopped` and `going`: the column of the second table. */
  left: Left | null
  /** For `usage` and `talk`, and for `stopped`: the failure that is shown. */
  failure: LessonFailure | null
  /** The lesson the button acts on: the one to continue, to start, or null for a new meeting. */
  lessonId: string | null
  /** The number of the lesson the words are about, for the bar's "lesson N" (wireframes D). */
  number: number
  /** The agreed length, for Ready. */
  minutes: number | null
  /**
   * The job that has stopped and that Try again, or opening the subject's
   * page, runs again (D84): the note of an ended lesson, or a preparation.
   * Also set for lesson 1's material, which the block does not show (D82).
   */
  stopped: { kind: "note" | "prepare"; lessonId: string } | null
}

const hasLearnerWords = (db: Db, lessonId: string) =>
  db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), eq(entry.who, "learner")))
    .get() !== undefined

/**
 * The subject's block (D81, D82). `now` is part of the signature D81 gives;
 * the block itself is read from the tables alone.
 */
export function subjectBlock(
  db: Db,
  subjectId: string,
  now: number
): SubjectBlock | null {
  void now
  const s = db.select().from(subject).where(eq(subject.id, subjectId)).get()
  if (!s) return null
  const lessons = db
    .select()
    .from(lesson)
    .where(eq(lesson.subjectId, subjectId))
    .orderBy(asc(lesson.number))
    .all()
  // A subject that is a chat is not one of these pages' (v3 D43).
  if (lessons.some((l) => l.sessionId !== null)) return null
  const points = db
    .select()
    .from(point)
    .where(eq(point.subjectId, subjectId))
    .orderBy(asc(point.position))
    .all()
  const open = lessons.find((l) => l.endedAt === null)
  const lastNumber = lessons.length ? lessons[lessons.length - 1].number : 0
  const base = {
    subjectId,
    name: s.name,
    notes: lessons.some((l) => l.agreedAt !== null),
    minutes: s.lessonMinutes,
    left: null,
    failure: null,
  }
  // Lesson 1's material is prepared while it goes on; when that stopped, the
  // block does not say so, but opening the page runs it again (D82, D84).
  const openPrepare =
    open &&
    open.agreedAt !== null &&
    open.preparedAt === null &&
    open.prepareFailure !== null
      ? { kind: "prepare" as const, lessonId: open.id }
      : null

  // The first three rows: a lesson that has not ended, whatever its preparing
  // does. A meeting with nothing said is not a talk left partway: with every
  // point taught it is the Start of the Finished row, and opens the same lesson.
  if (open && open.agreedAt === null && hasLearnerWords(db, open.id))
    return {
      ...base,
      row: "talk",
      title: { kind: open.number === 1 ? "firstMeeting" : "whatsNext" },
      failure: open.failure === "usage_limit" ? "usage_limit" : null,
      lessonId: open.id,
      number: open.number,
      stopped: null,
    }
  if (open && open.startedAt !== null)
    return {
      ...base,
      row: open.failure === "usage_limit" ? "usage" : "waiting",
      title: { kind: "lesson", text: open.title ?? "" },
      failure: open.failure === "usage_limit" ? "usage_limit" : null,
      lessonId: open.id,
      number: open.number,
      stopped: openPrepare,
    }

  // What is left (D82).
  const ended = lessons.filter((l) => l.endedAt !== null)
  const last = ended[ended.length - 1]
  const noteLeft = last !== undefined && last.noteSavedAt === null
  const taught = new Set(
    points.filter((p) => p.taughtDay !== null).map((p) => p.id)
  )
  for (const l of ended)
    if (l.noteSavedAt === null)
      for (const id of taughtIn(db, l.id)) taught.add(id)
  const firstLeft = points.find((p) => !taught.has(p.id))
  const allTaught = firstLeft === undefined
  // The next lesson: made, agreed and not started.
  const next = open && open.agreedAt !== null ? open : undefined
  const nextLeft = !allTaught && !(next && next.preparedAt !== null)

  if (!noteLeft && !nextLeft) {
    if (allTaught)
      return {
        ...base,
        row: "finished",
        title: { kind: "finished" },
        lessonId: open?.id ?? null,
        number: open?.number ?? lastNumber + 1,
        stopped: null,
      }
    return {
      ...base,
      row: "ready",
      title: { kind: "lesson", text: next!.title ?? "" },
      lessonId: next!.id,
      number: next!.number,
      stopped: null,
    }
  }

  const left: Left = noteLeft ? (nextLeft ? "both" : "note") : "next"
  // The job of what is left first: the note's, else the preparing's (D82).
  const job = noteLeft
    ? { kind: "note" as const, lesson: last, failure: last.afterFailure }
    : next
      ? { kind: "prepare" as const, lesson: next, failure: next.prepareFailure }
      : null
  const failure = job?.failure ?? null
  return {
    ...base,
    row: failure ? "stopped" : "going",
    title: allTaught
      ? { kind: "finished" }
      : { kind: "lesson", text: next?.title ?? firstLeft.text },
    left,
    failure,
    lessonId: job?.lesson.id ?? null,
    number: next?.number ?? lastNumber + 1,
    stopped:
      job && failure ? { kind: job.kind, lessonId: job.lesson.id } : null,
  }
}

/** The subjects, the one last worked on first (D87). */
export function subjectIds(db: Db): string[] {
  return db
    .select({ id: subject.id })
    .from(subject)
    .orderBy(
      desc(subject.lastWorkedAt),
      asc(subject.createdAt),
      asc(subject.id)
    )
    .all()
    .map((r) => r.id)
}

/** What a block's link goes to (D83). */
export type BlockLink = "manageUsage" | "openSettings"

type Cell = "both" | "next" | "note"
type Kind = "going" | LessonFailure

/**
 * The 20 sentences after a lesson (v2.1 D22): what is left × what stopped it
 * × Today or the bar. The bar's lessons have a number, so its `both` and
 * `next` cells are functions; its note-only ones are Today's. Each is a line
 * of the list that ends with its link's words (D23).
 */
const TODAY_WORDS = {
  going: {
    both: "afterLesson.yourTutorIsWritingYour",
    next: "afterLesson.yourTutorIsPreparingThis",
    note: "afterLesson.yourTutorIsWritingYour2",
  },
  usage_limit: {
    both: "afterLesson.chatgptUsageLimitReachedBefore",
    next: "afterLesson.chatgptUsageLimitReachedBefore2",
    note: "afterLesson.chatgptUsageLimitReachedBefore3",
  },
  cannot_use: {
    both: "afterLesson.platoCantUseYourChatgpt",
    next: "afterLesson.platoCantUseYourChatgpt2",
    note: "afterLesson.platoCantUseYourChatgpt3",
  },
  could_not_finish: {
    both: "afterLesson.yourTutorCouldntFinishYour",
    next: "afterLesson.yourTutorCouldntPrepareThis",
    note: "afterLesson.yourTutorCouldntFinishYour2",
  },
} as const satisfies Record<Kind, Record<Cell, keyof Words>>

const BAR_WORDS = {
  going: {
    both: "subject.yourTutorIsWritingYour",
    next: "subject.yourTutorIsPreparingLesson",
  },
  usage_limit: {
    both: "subject.chatgptUsageLimitReachedBefore",
    next: "subject.chatgptUsageLimitReachedBefore2",
  },
  cannot_use: {
    both: "subject.platoCantUseYourChatgpt",
    next: "subject.platoCantUseYourChatgpt2",
  },
  could_not_finish: {
    both: "subject.yourTutorCouldntFinishYour",
    next: "subject.yourTutorCouldntPrepareLesson",
  },
} as const

/**
 * The words below the title (wireframes C, both tables). On the subject's bar
 * there is no title, so "this lesson" is "lesson N" (wireframes D). The
 * link's own words end the list's line; they are cut off here and the page
 * draws them as the link (D23).
 */
export function blockWords(
  w: Words,
  b: SubjectBlock,
  where: "today" | "bar" = "today"
): { text: string; link: BlockLink | null } {
  const plain = (text: string) => ({ text, link: null })
  switch (b.row) {
    case "talk":
    case "usage":
    case "waiting":
      return plain(
        b.failure === "usage_limit"
          ? w["today.chatgptUsageLimitReached"]
          : w["today.youLeftPartway"]
      )
    case "finished":
      return plain(w["today.startToChooseWhatsNext"])
    case "ready":
      return plain(w["today.about"](b.minutes ?? 15))
  }
  const kind: Kind =
    b.row === "going" ? "going" : (b.failure ?? "could_not_finish")
  const cell = b.left!
  const line =
    where === "bar" && cell !== "note"
      ? (w[BAR_WORDS[kind][cell]] as (n: number) => string)(b.number)
      : (w[TODAY_WORDS[kind][cell]] as string)
  const link: BlockLink | null =
    kind === "usage_limit"
      ? "manageUsage"
      : kind === "cannot_use"
        ? "openSettings"
        : null
  if (!link) return plain(line)
  const ending =
    link === "manageUsage"
      ? w["connections.manageUsage"]
      : w["underBox.openSettings"]
  if (!line.endsWith(ending))
    throw new Error(`A sentence with a link must end with the link's words`)
  return { text: line.slice(0, -ending.length).trimEnd(), link }
}

/** The block's title as shown: the lesson's own, or a line of the list (wireframes C). */
export function blockTitle(w: Words, b: SubjectBlock): string {
  switch (b.title.kind) {
    case "lesson":
      return b.title.text
    case "firstMeeting":
      return w["today.firstMeeting"]
    case "whatsNext":
      return w["today.whatsNext"]
    case "finished":
      return w["today.finished"]
  }
}

/** The button: Continue, Try again, Start or none, as the list's key (D25). */
export function blockButton(
  b: SubjectBlock
): "continue" | "tryAgain" | "start" | null {
  switch (b.row) {
    case "talk":
    case "usage":
    case "waiting":
      return "continue"
    case "stopped":
      return "tryAgain"
    case "going":
      return null
    default:
      return "start"
  }
}
