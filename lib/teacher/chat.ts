// What a chat gives the teacher and the page (v3 plan: The chat's data, What
// the teacher is given; D42, D51–D54). The only file that turns `tutor` in
// `entry.who` into `teacher`.

import { and, asc, desc, eq, gt, lt } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, lesson, subject, turn } from "@/lib/db/schema"
import { entryKind } from "@/lib/chat/options"
import type { Piece } from "@/lib/chat/pieces"

import { PART } from "./limits"
import { MAX_GIVEN, pictureOf, picturesOf, type Shown } from "./pictures"
import type { ChatMessage } from "./teacher-tools"

type Entry = typeof entry.$inferSelect

export const whoOf = (who: Entry["who"]) =>
  who === "tutor" ? ("teacher" as const) : ("learner" as const)

/** What a press names: an `options` entry and one of its list (v3.2 D20). */
export interface Press {
  entry: number
  /** `null` is Not sure. */
  index: number | null
}

const bodyOf = (row: Entry) =>
  JSON.parse(row.body) as {
    text?: string
    description?: string
    option?: Press
  }

/** How the teacher is told Not sure: FR-004 has it say what it means (D23). */
export const NOT_SURE_TOLD =
  "not sure (a button Plato adds: the learner does not know)"

/** An `options` entry of this chat, or nothing. */
export function optionsAt(db: Db, lessonId: string, id: number) {
  const row = db
    .select()
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), eq(entry.id, id)))
    .get()
  if (!row || entryKind(row) !== "options") return null
  return JSON.parse(row.body) as { question: number; options: string[] }
}

/** What the teacher is told of a press (D23). */
function toldOf(db: Db, lessonId: string, row: Entry) {
  const press = bodyOf(row).option
  if (!press) return {}
  const { question, options } = optionsAt(db, lessonId, press.entry)!
  const asked = db.select().from(entry).where(eq(entry.id, question)).get()!
  return {
    option: {
      question: bodyOf(asked).text!,
      options,
      pressed: press.index === null ? NOT_SURE_TOLD : options[press.index],
    },
  }
}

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
export const entriesOf = (db: Db, lessonId: string) =>
  db
    .select()
    .from(entry)
    .where(eq(entry.lessonId, lessonId))
    .orderBy(asc(entry.id))
    .all()

export type Block =
  | { type: "text"; text: string }
  | {
      type: "image"
      source: { type: "base64"; media_type: string; data: string }
    }

/**
 * A turn's user message, read when its program starts (D47, D51, D91): the
 * fields, the learner's words as they were typed, then the pictures.
 */
export function messageContent(
  db: Db,
  turnId: string,
  opts: { newSession: boolean; now: number; zone: string }
): Block[] {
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
  const waiting = said.filter((e) => e.id > answered && e !== message)
  const shown = picturesOf(
    db,
    [...waiting, message].map((e) => e.id)
  )
  const idsOf = (e: Entry) => shown.get(e.id)?.map((p) => String(p.id)) ?? []
  const withPictures = (e: Entry) =>
    idsOf(e).length ? { pictures: idsOf(e) } : {}
  const unanswered = waiting.map((e) => ({
    sent_at: time(e.createdAt),
    text: bodyOf(e).text,
    ...withPictures(e),
    ...toldOf(db, chat.id, e),
  }))
  // This message's, then the newest that got no answer (D92).
  const given = [message, ...waiting.toReversed()]
    .flatMap(idsOf)
    .slice(0, MAX_GIVEN)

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
    .filter((e) => entryKind(e) !== "options")
    .map((e) => ({ type: e.kind, ...bodyOf(e) }))

  const fields = {
    subject_id: id,
    subject_name: name,
    sent_at: time(message.createdAt),
    now: time(opts.now),
    previous_message_at: previous ? time(previous.createdAt) : null,
    new_session: opts.newSession,
    ...withPictures(message),
    ...toldOf(db, chat.id, message),
    ...(unfinished ? { last_answer: { state: unfinished, pieces } } : {}),
    ...(unanswered.length ? { unanswered } : {}),
  }
  const words = bodyOf(message).text!
  return [
    {
      type: "text",
      text: `From Plato, about this message:\n${JSON.stringify(fields, null, 2)}`,
    },
    // The model's API refuses a block with no words.
    ...(/\S/.test(words) ? [{ type: "text" as const, text: words }] : []),
    ...given.flatMap((id): Block[] => {
      const { type, data } = pictureOf(db, chat.id, id)!
      return [
        { type: "text", text: `Picture ${id}:` },
        {
          type: "image",
          source: {
            type: "base64",
            media_type: type,
            data: data.toString("base64"),
          },
        },
      ]
    }),
  ]
}

/** Entries as the page gets them (D42, D50, D86). */
function toEvents(db: Db, rows: Entry[]) {
  const pictures = picturesOf(
    db,
    rows.map((r) => r.id)
  )
  return rows.map((row) => toEvent(row, pictures.get(row.id)))
}

function toEvent(row: Entry, pictures?: Shown[]) {
  return {
    ...(JSON.parse(row.body) as Record<string, unknown>),
    id: row.id,
    who: whoOf(row.who),
    kind: entryKind(row),
    at: row.createdAt,
    turnId: row.turnId,
    clientId: row.clientId,
    ...(pictures ? { pictures } : {}),
  }
}

/** Up to `PART` entries below `before`, or the newest ones; oldest first. */
export function partBefore(db: Db, lessonId: string, before?: number) {
  const rows = db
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
  return toEvents(db, rows.reverse())
}

/** Every entry above `after`, for the stream. */
export function entriesSince(db: Db, lessonId: string, after: number) {
  const rows = db
    .select()
    .from(entry)
    .where(and(eq(entry.lessonId, lessonId), gt(entry.id, after)))
    .orderBy(asc(entry.id))
    .all()
  return toEvents(db, rows)
}

/** Saves one piece of the teacher's. The caller has looked at the turn (D48). */
export function insertPiece(
  db: Db,
  lessonId: string,
  turnId: string,
  piece: Piece,
  at: number
): number {
  const { type, point, ...rest } = piece
  return db
    .insert(entry)
    .values({
      lessonId,
      who: "tutor",
      kind: type,
      body: JSON.stringify(rest),
      pointId: point ?? null,
      turnId,
      createdAt: at,
    })
    .returning({ id: entry.id })
    .get().id
}

/** A question's options, after its answer ended well (v3.2 D5). */
export function insertOptions(
  db: Db,
  lessonId: string,
  turnId: string,
  asked: { question: number; options: string[] },
  at: number
): void {
  db.insert(entry)
    .values({
      lessonId,
      who: "tutor",
      kind: "question",
      body: JSON.stringify(asked),
      turnId,
      createdAt: at,
    })
    .run()
}

/** `look_back`'s words for a question's options (D24). */
function optionsTold(
  db: Db,
  lessonId: string,
  id: number,
  options: string[]
): string {
  // The first message after them answered them, wherever `look_back` started.
  const next = db
    .select()
    .from(entry)
    .where(
      and(
        eq(entry.lessonId, lessonId),
        eq(entry.who, "learner"),
        gt(entry.id, id)
      )
    )
    .orderBy(asc(entry.id))
    .get()
  const press = next && bodyOf(next).option
  return [
    "Options:",
    ...options.map((o) => `- ${o}`),
    ...(press?.entry === id
      ? [
          `Pressed: ${press.index === null ? NOT_SURE_TOLD : options[press.index]}`,
        ]
      : []),
  ].join("\n")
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
      if (e.kind === "options") {
        const { options } = e as unknown as { options: string[] }
        yield {
          id: e.id,
          at: localTime(e.at, zone),
          who: e.who,
          text: optionsTold(db, lessonId, e.id, options),
          pictures: [],
        }
        continue
      }
      const body = e as { text?: string; description?: string }
      yield {
        id: e.id,
        at: localTime(e.at, zone),
        who: e.who,
        // A diagram is told in words (D55).
        text: body.text ?? body.description ?? "",
        pictures: e.pictures?.map((p) => String(p.id)) ?? [],
      }
    }
    from = part[0].id
  }
}

/** What the learner wrote in this chat, for `read_page`. */
export function* learnerWords(db: Db, lessonId: string): Generator<string> {
  for (const e of entriesOf(db, lessonId)) {
    // An option that was pressed is the teacher's words (D25).
    const { text, option } = bodyOf(e)
    if (e.who === "learner" && !option) yield text!
  }
}
