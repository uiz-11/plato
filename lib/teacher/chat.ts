// What a chat gives the teacher and the page (v3 plan: The chat's data, What
// the teacher is given; D42, D51–D54). The only file that turns `tutor` in
// `entry.who` into `teacher`.

import { and, asc, desc, eq, gt, lt } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, lesson, subject, turn } from "@/lib/db/schema"
import type { Piece } from "@/lib/tutor/pieces"

import type { ChatMessage } from "./teacher-tools"

/** How many messages the page is given at a time. */
export const PART = 50

type Entry = typeof entry.$inferSelect

export const whoOf = (who: Entry["who"]) =>
  who === "tutor" ? ("teacher" as const) : ("learner" as const)

const bodyOf = (row: Entry) =>
  JSON.parse(row.body) as { text?: string; description?: string }

/** `2026-12-24T18:03:05+08:00`: the time in `zone`, with its offset. */
export function localTime(at: number, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value])
  )
  const wall = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
  const minutes = Math.round((Date.parse(`${wall}Z`) - at) / 60_000)
  const two = (n: number) => String(n).padStart(2, "0")
  const size = Math.abs(minutes)
  return `${wall}${minutes < 0 ? "-" : "+"}${two(Math.floor(size / 60))}:${two(size % 60)}`
}

/** The chat's entries, oldest first. */
const entriesOf = (db: Db, lessonId: string) =>
  db
    .select()
    .from(entry)
    .where(eq(entry.lessonId, lessonId))
    .orderBy(asc(entry.id))
    .all()

/**
 * The two blocks of a turn's user message, read when its program starts
 * (D47, D51): the fields, then the learner's words as they were typed.
 */
export function messageContent(
  db: Db,
  turnId: string,
  opts: { newSession: boolean; now: number; zone: string }
): { type: "text"; text: string }[] {
  const own = db.select().from(turn).where(eq(turn.id, turnId)).get()!
  const chat = db
    .select()
    .from(lesson)
    .where(eq(lesson.id, own.lessonId))
    .get()!
  const { id, name } = db
    .select({ id: subject.id, name: subject.name })
    .from(subject)
    .where(eq(subject.id, chat.subjectId))
    .get()!
  const entries = entriesOf(db, chat.id)
  const time = (at: number) => localTime(at, opts.zone)

  // No message is taken while a turn runs: the last one is this turn's.
  const said = entries.filter((e) => e.who === "learner")
  const message = said[said.length - 1]
  const previous = said[said.length - 2]

  const before = db
    .select()
    .from(turn)
    .where(and(eq(turn.lessonId, chat.id), lt(turn.seq, own.seq)))
    .orderBy(asc(turn.seq))
    .all()
  // A turn with a piece answered all it carried (D52).
  const withPiece = new Set(entries.map((e) => e.turnId))
  const answered = Math.max(
    0,
    ...before.filter((t) => withPiece.has(t.id)).map((t) => t.afterEntryId)
  )
  const unanswered = said
    .filter((e) => e.id > answered && e !== message)
    .map((e) => ({ sent_at: time(e.createdAt), text: bodyOf(e).text }))

  // Every answer since the last finished one is still on the page (D53).
  const last = before[before.length - 1]
  const unfinished =
    last?.state === "failed" || last?.state === "stopped" ? last.state : null
  const since = before.slice(
    before.findLastIndex((t) => t.state === "done") + 1
  )
  const ids = new Set(since.map((t) => t.id))
  const pieces = entries
    .filter((e) => e.turnId !== null && ids.has(e.turnId))
    .map((e) => ({ type: e.kind, ...bodyOf(e) }))

  const fields = {
    subject_id: id,
    subject_name: name,
    sent_at: time(message.createdAt),
    now: time(opts.now),
    previous_message_at: previous ? time(previous.createdAt) : null,
    new_session: opts.newSession,
    ...(unfinished ? { last_answer: { state: unfinished, pieces } } : {}),
    ...(unanswered.length ? { unanswered } : {}),
  }
  return [
    {
      type: "text",
      text: `From Plato, about this message:\n${JSON.stringify(fields, null, 2)}`,
    },
    { type: "text", text: bodyOf(message).text! },
  ]
}

/** One entry as the page gets it (D42, D50). */
export function toEvent(row: Entry) {
  return {
    ...(JSON.parse(row.body) as Record<string, unknown>),
    id: row.id,
    who: whoOf(row.who),
    kind: row.kind,
    at: row.createdAt,
    turnId: row.turnId,
    clientId: row.clientId,
  }
}

/** Up to `PART` entries below `before`, or the newest ones; oldest first. */
export function partBefore(db: Db, lessonId: string, before?: number) {
  return db
    .select()
    .from(entry)
    .where(
      and(
        eq(entry.lessonId, lessonId),
        before === undefined ? undefined : lt(entry.id, before)
      )
    )
    .orderBy(desc(entry.id))
    .limit(PART)
    .all()
    .reverse()
    .map(toEvent)
}

/** Every entry above `after`, for the stream. */
export function entriesSince(db: Db, lessonId: string, after: number) {
  return db
    .select()
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), gt(entry.id, after)))
    .orderBy(asc(entry.id))
    .all()
    .map(toEvent)
}

/** Saves one piece of the teacher's. The caller has looked at the turn (D48). */
export function insertPiece(
  db: Db,
  lessonId: string,
  turnId: string,
  piece: Piece,
  at: number
): void {
  const { type, point, ...rest } = piece
  db.insert(entry)
    .values({
      lessonId,
      who: "tutor",
      kind: type,
      body: JSON.stringify(rest),
      pointId: point ?? null,
      turnId,
      createdAt: at,
    })
    .run()
}

/** For `look_back`: the chat's messages before `before`, the newest first. */
export function* messagesBefore(
  db: Db,
  lessonId: string,
  zone: string,
  before?: number
): Generator<ChatMessage> {
  let from = before
  for (;;) {
    const part = partBefore(db, lessonId, from)
    if (!part.length) return
    for (const e of part.toReversed()) {
      const body = e as { text?: string; description?: string }
      yield {
        id: e.id,
        at: localTime(e.at, zone),
        who: e.who,
        // A diagram is told in words (D55).
        text: body.text ?? body.description ?? "",
        pictures: [],
      }
    }
    from = part[0].id
  }
}

/** What the learner wrote in this chat, for `read_page`. */
export function* learnerWords(db: Db, lessonId: string): Generator<string> {
  for (const e of entriesOf(db, lessonId))
    if (e.who === "learner") yield bodyOf(e).text!
}
