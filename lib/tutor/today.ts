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

/**
 * The words below the title (wireframes C, both tables). On the subject's bar
 * there is no title, so "this lesson" is "lesson N" (wireframes D).
 */
export function blockWords(
  b: SubjectBlock,
  where: "today" | "bar" = "today"
): { text: string; link: BlockLink | null } {
  const plain = (text: string) => ({ text, link: null })
  switch (b.row) {
    case "talk":
    case "usage":
      return plain(
        b.failure === "usage_limit"
          ? "ChatGPT usage limit reached"
          : "You left partway"
      )
    case "waiting":
      return plain("You left partway")
    case "finished":
      return plain("Start to choose what’s next")
    case "ready":
      return plain(`About ${b.minutes ?? 15} min`)
  }
  const lesson = where === "bar" ? `lesson ${b.number}` : "this lesson"
  const left = b.left!
  if (b.row === "going")
    return plain(
      {
        both: `Your tutor is writing your note and preparing ${lesson}. You can close Plato.`,
        next: `Your tutor is preparing ${lesson}. You can close Plato.`,
        note: "Your tutor is writing your note. You can close Plato.",
      }[left]
    )
  switch (b.failure) {
    case "usage_limit":
      return {
        text: {
          both: `ChatGPT usage limit reached before your tutor finished your note and ${lesson}.`,
          next: `ChatGPT usage limit reached before your tutor finished preparing ${lesson}.`,
          note: "ChatGPT usage limit reached before your tutor finished your note.",
        }[left],
        link: "manageUsage",
      }
    case "cannot_use":
      return {
        text: {
          both: `Plato can’t use your ChatGPT account, so your note and ${lesson} aren’t finished.`,
          next: `Plato can’t use your ChatGPT account, so ${lesson} isn’t prepared.`,
          note: "Plato can’t use your ChatGPT account, so your note isn’t finished.",
        }[left],
        link: "openSettings",
      }
    default:
      return plain(
        {
          both: `Your tutor couldn’t finish your note and ${lesson}.`,
          next: `Your tutor couldn’t prepare ${lesson}.`,
          note: "Your tutor couldn’t finish your note.",
        }[left]
      )
  }
}

/** The block's title as shown (wireframes C). */
export function blockTitle(b: SubjectBlock): string {
  switch (b.title.kind) {
    case "firstMeeting":
      return "First meeting"
    case "whatsNext":
      return "What’s next"
    case "finished":
      return "Finished"
    default:
      return b.title.text
  }
}

/** The button: Continue, Try again, Start or none (wireframes C). */
export function blockButton(
  b: SubjectBlock
): "Continue" | "Try again" | "Start" | null {
  switch (b.row) {
    case "talk":
    case "usage":
    case "waiting":
      return "Continue"
    case "stopped":
      return "Try again"
    case "going":
      return null
    default:
      return "Start"
  }
}
