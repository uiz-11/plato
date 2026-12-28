// What a chat's page can do, and the turns that answer it (v3 plan: A call,
// Failures; D41, D46–D50, D55). Every way out of an action is synchronous; the
// teacher's program runs on its own.

import { MAX_SAY } from "./limits"
import { randomUUID } from "node:crypto"

import { and, desc, eq, gt, isNotNull, lt } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, lesson, settings, subject, turn } from "@/lib/db/schema"
import { NOT_SURE } from "@/lib/chat/options"
import { wakeLesson } from "@/lib/chat/events"
import { reviewsShut } from "@/lib/chat/reviews"
import { countText } from "@/lib/chat/text-count"
import { toLanguage } from "@/lib/words/languages"

import {
  insertOptions,
  insertPiece,
  learnerWords,
  messageContent,
  messagesBefore,
  optionsAt,
  type Press,
} from "./chat"
import {
  abortTeachers,
  runningTeachers,
  runTeacher,
  stopTeacher,
  type End,
  type TeacherDeps,
} from "./claude"
import { entryByClientId } from "./lessons"
import { check, insertPictures, pictureOf } from "./pictures"
import { signal } from "./presence"
import { classroom } from "./profile"
import { openTools, type ToolChat } from "./teacher-tools"

export { MAX_SAY }

/** The most characters of a subject's name; a longer one is cut (D70). */
const MAX_NAME = 80

export interface ChatDeps {
  db: Db
  now: () => number
  /** Plato's time zone. */
  zone: string
  teacher: Omit<TeacherDeps, "tools">
  /** Where the teacher's program finds the tool route. */
  address: string
}

export interface ChatState {
  writing: boolean
  /** The running turn, or the failed one. */
  callId: string | null
  failure: string | null
  resetsAt: number | null
  subjectName: string | null
}

export interface ChatAnswer {
  status: number
  body: {
    error?: string
    id?: number
    duplicate?: boolean
    lessonId?: string
    state?: ChatState
  }
}

/** The row of a chat; a lesson has no session and is not one. */
export function chatOf(db: Db, lessonId: string) {
  // Not found yet by any address or action (v3.3 D9).
  if (reviewsShut(lessonId)) return null
  return (
    db
      .select()
      .from(lesson)
      .where(and(eq(lesson.id, lessonId), isNotNull(lesson.sessionId)))
      .get() ?? null
  )
}

const lastTurn = (db: Db, lessonId: string) =>
  db
    .select()
    .from(turn)
    .where(eq(turn.lessonId, lessonId))
    .orderBy(desc(turn.seq))
    .get()

/** What the page is told of the chat's latest turn (D50). */
export function chatState(db: Db, lessonId: string): ChatState | null {
  const chat = chatOf(db, lessonId)
  if (!chat) return null
  const last = lastTurn(db, lessonId)
  const failed = last?.state === "failed"
  return {
    writing: last?.state === "running",
    callId: last && (failed || last.state === "running") ? last.id : null,
    failure: failed ? last.failure : null,
    resetsAt: failed ? last.resetsAt : null,
    subjectName:
      db
        .select({ name: subject.name })
        .from(subject)
        .where(eq(subject.id, chat.subjectId))
        .get()?.name ?? null,
  }
}

// Kept on globalThis: the routes and the worker are bundled apart.
const g = globalThis as {
  __platoChats?: {
    /** Each chat's latest program, to start the next one after it (D47). */
    last: Map<string, Promise<void>>
    /** Turns whose program is not started yet, with their chats. */
    waiting: Map<string, string>
    /** Each running turn's options, until its answer is complete (v3.2 D5). */
    asked: Map<string, { question: number; options: string[] }>
  }
}
const chats = () =>
  (g.__platoChats ??= {
    last: new Map(),
    waiting: new Map(),
    asked: new Map(),
  })

/** The turns this process is answering, or is about to. */
export function runningChatTurns(): ReadonlySet<string> {
  return new Set([...chats().waiting.keys(), ...runningTeachers()])
}

/** For a subject being deleted: no program of these chats goes on or starts. */
export function abortChats(lessonIds: ReadonlySet<string>): void {
  for (const [turnId, lessonId] of chats().waiting)
    if (lessonIds.has(lessonId)) chats().waiting.delete(turnId)
  abortTeachers(lessonIds)
}

const isRunning = (db: Db, turnId: string) =>
  db.select({ state: turn.state }).from(turn).where(eq(turn.id, turnId)).get()
    ?.state === "running"

/** The time to the first piece, counted from when the message was taken (D49). */
function timeFirstPiece(db: Db, turnId: string, at: number): void {
  const row = db.select().from(turn).where(eq(turn.id, turnId)).get()!
  if (row.firstPieceMs === null)
    db.update(turn)
      .set({ firstPieceMs: at - row.startedAt })
      .where(eq(turn.id, turnId))
      .run()
}

/** Writes how a turn ended, once; closing words are saved with `done`. */
function closeTurn(
  deps: ChatDeps,
  lessonId: string,
  turnId: string,
  end: End
): void {
  const asked = chats().asked.get(turnId)
  chats().asked.delete(turnId)
  // Its rows are going.
  if (end.kind === "deleted") return
  const at = deps.now()
  deps.db.transaction((tx) => {
    const db = tx as unknown as Db
    if (!isRunning(db, turnId)) return
    if (end.kind === "done") {
      for (const text of end.words) {
        insertPiece(db, lessonId, turnId, { type: "text", text }, at)
        timeFirstPiece(db, turnId, at)
      }
      if (asked) insertOptions(db, lessonId, turnId, asked, at)
    }
    db.update(turn)
      .set({
        state: end.kind,
        endedAt: at,
        ...(end.kind === "failed"
          ? { failure: end.failure, resetsAt: end.resetsAt ?? null }
          : {}),
      })
      .where(eq(turn.id, turnId))
      .run()
  })
  wakeLesson(lessonId)
}

/** What the teacher's tools reach of this turn's chat. */
function toolChat(deps: ChatDeps, lessonId: string, turnId: string): ToolChat {
  const { db } = deps
  /** Runs `write` only while the turn does, in one transaction (D48). */
  const whileRunning = (write: (tx: Db) => void) => {
    const done = db.transaction((tx) => {
      if (!isRunning(tx as unknown as Db, turnId)) return false
      write(tx as unknown as Db)
      return true
    })
    if (done) wakeLesson(lessonId)
    return done
  }
  return {
    running: () => isRunning(db, turnId),
    savePiece: (piece, options) => {
      let id = 0
      const saved = whileRunning((tx) => {
        id = insertPiece(tx, lessonId, turnId, piece, deps.now())
        timeFirstPiece(tx, turnId, deps.now())
      })
      if (saved && options) chats().asked.set(turnId, { question: id, options })
      return saved
    },
    hasOptions: () => chats().asked.has(turnId),
    nameSubject: (name) =>
      whileRunning((tx) => setName(tx, chatOf(tx, lessonId)!.subjectId, name)),
    messages: (before) => messagesBefore(db, lessonId, deps.zone, before),
    picture: (id) => pictureOf(db, lessonId, id),
    learnerWords: () => learnerWords(db, lessonId),
  }
}

/** Starts a waiting turn's program. All of the call is read now (D47). */
async function answer(
  deps: ChatDeps,
  lessonId: string,
  turnId: string
): Promise<void> {
  const { db } = deps
  const chat = chatOf(db, lessonId)
  const own = db.select().from(turn).where(eq(turn.id, turnId)).get()
  if (!chat || own?.state !== "running") return
  const earlier = db
    .select({ id: turn.id })
    .from(turn)
    .where(and(eq(turn.lessonId, lessonId), lt(turn.seq, own.seq)))
    .get()
  const { home, teacher } = deps.teacher
  await runTeacher(
    {
      ...deps.teacher,
      tools: {
        // No teacher, no profile: nothing gets as far as opening them.
        open: (_, folder) =>
          openTools(folder, {
            chat: toolChat(deps, lessonId, turnId),
            memory: classroom(home, teacher!),
            address: deps.address,
          }),
      },
    },
    {
      turnId,
      chatId: lessonId,
      sessionId: chat.sessionId!,
      first: !earlier,
      content: (newSession) =>
        messageContent(db, turnId, {
          newSession,
          now: deps.now(),
          zone: deps.zone,
        }),
      hasPiece: () =>
        db
          .select({ id: entry.id })
          .from(entry)
          .where(eq(entry.turnId, turnId))
          .get() !== undefined,
      sessionLost: (id) =>
        void db
          .update(lesson)
          .set({ sessionId: id })
          .where(eq(lesson.id, lessonId))
          .run(),
      close: (end) => closeTurn(deps, lessonId, turnId, end),
    }
  )
}

function launch(deps: ChatDeps, lessonId: string, turnId: string): void {
  const { last, waiting } = chats()
  waiting.set(turnId, lessonId)
  const next: Promise<void> = (last.get(lessonId) ?? Promise.resolve())
    .then(() => {
      // One stopped or deleted while it waited has no running row to answer.
      waiting.delete(turnId)
      return answer(deps, lessonId, turnId)
    })
    .catch((error: unknown) => console.error("The teacher's turn:", error))
    .finally(() => {
      if (last.get(lessonId) === next) last.delete(lessonId)
    })
  last.set(lessonId, next)
}

/** A new turn's row, after everything on the page. */
function addTurn(db: Db, lessonId: string, at: number): string {
  const id = randomUUID()
  const after = db
    .select({ id: entry.id })
    .from(entry)
    .where(eq(entry.lessonId, lessonId))
    .orderBy(desc(entry.id))
    .get()
  db.insert(turn)
    .values({
      id,
      lessonId,
      seq: (lastTurn(db, lessonId)?.seq ?? 0) + 1,
      afterEntryId: after?.id ?? 0,
      startedAt: at,
    })
    .run()
  return id
}

const answered = (
  deps: ChatDeps,
  lessonId: string,
  extra: ChatAnswer["body"] = {}
): ChatAnswer => ({
  status: 200,
  body: { ...extra, state: chatState(deps.db, lessonId) ?? undefined },
})

const refuse = (
  status: number,
  error: string,
  state?: ChatState | null
): ChatAnswer => ({
  status,
  body: { error, ...(state ? { state } : {}) },
})

const isPageId = (id: unknown): id is string =>
  typeof id === "string" && /^[\w-]{8,64}$/.test(id)

/** A new subject and its empty chat, under the id the page made (D41). */
export function newChat(deps: ChatDeps, input: { id?: unknown }): ChatAnswer {
  const { id } = input
  if (!isPageId(id)) return refuse(400, "Send { id } with an id the page made")
  const { db } = deps
  const made = db.transaction((tx) => {
    const found = tx.select().from(subject).where(eq(subject.id, id)).get()
    if (found)
      return tx
        .select({ id: lesson.id })
        .from(lesson)
        .where(and(eq(lesson.subjectId, id), isNotNull(lesson.sessionId)))
        .get()?.id
    const at = deps.now()
    const lessonId = randomUUID()
    tx.insert(subject).values({ id, createdAt: at, lastWorkedAt: at }).run()
    tx.insert(lesson)
      .values({
        id: lessonId,
        subjectId: id,
        number: 1,
        sessionId: randomUUID(),
        createdAt: at,
      })
      .run()
    return lessonId
  })
  if (!made) return refuse(409, "This id is another subject's")
  wakeLesson(made)
  return answered(deps, made, { lessonId: made })
}

/**
 * The learner's message with its pictures, and the turn that answers it, saved
 * together (D46, D90).
 */
export function say(
  deps: ChatDeps,
  lessonId: string,
  input: {
    id?: unknown
    text?: unknown
    pictures?: Buffer[]
    smalls?: Buffer[]
    option?: unknown
  }
): ChatAnswer {
  const { db } = deps
  const chat = chatOf(db, lessonId)
  if (!chat) return refuse(404, "No such chat")
  const { id, text, pictures = [], smalls = [] } = input
  if (!isPageId(id))
    return refuse(400, "Send { id, text } with an id the page made")
  // Looked up first: a message that arrived is not refused for its own answer.
  const hit = entryByClientId(db, lessonId, id)
  if (hit) return answered(deps, lessonId, { id: hit.id, duplicate: true })
  if (input.option !== undefined) return press(deps, chat, id, input)
  if (typeof text !== "string" || countText(text) > MAX_SAY)
    return refuse(400, `Send { id, text } with at most ${MAX_SAY} characters`)
  const hasWords = /\S/.test(text)
  if (!hasWords && !pictures.length)
    return refuse(400, "Send { id, text } with some words or a picture")
  const checked = check(pictures, smalls)
  if (typeof checked === "string") return refuse(400, checked)
  if (lastTurn(db, lessonId)?.state === "running")
    return refuse(409, "The teacher is writing")
  return take(deps, chat, id, { text: hasWords ? text : "" }, checked)
}

/** A press of an option, after the id was looked up (v3.2 D20 to D22). */
function press(
  deps: ChatDeps,
  chat: NonNullable<ReturnType<typeof chatOf>>,
  id: string,
  input: { text?: unknown; pictures?: Buffer[]; option?: unknown }
): ChatAnswer {
  const { db } = deps
  const lessonId = chat.id
  const given = (input.option ?? {}) as Partial<Press>
  if (
    !Number.isInteger(given.entry) ||
    !(given.index === null || Number.isInteger(given.index)) ||
    input.text !== undefined ||
    input.pictures?.length
  )
    return refuse(400, "Send { id, option: { entry, index } } alone")
  const { entry: named, index } = given as Press
  const no = (error: string) => refuse(409, error, chatState(db, lessonId))
  if (lastTurn(db, lessonId)?.state === "running")
    return no("The teacher is writing")
  const asked = optionsAt(db, lessonId, named)
  const later = db
    .select({ id: entry.id })
    .from(entry)
    .where(
      and(
        eq(entry.lessonId, lessonId),
        eq(entry.who, "learner"),
        gt(entry.id, named)
      )
    )
    .get()
  if (!asked || later) return no("These options are not open")
  if (index !== null && (index < 0 || index >= asked.options.length))
    return refuse(400, "There is no such option")
  const saved = toLanguage(db.select().from(settings).get()?.language)
  const text =
    index === null ? NOT_SURE[saved === "en" ? 0 : 1] : asked.options[index]
  return take(deps, chat, id, {
    text,
    option: { entry: named, index },
  })
}

/** Saves a message the chat takes and starts the turn that answers it. */
function take(
  deps: ChatDeps,
  chat: NonNullable<ReturnType<typeof chatOf>>,
  id: string,
  body: { text: string; option?: Press },
  pictures: Exclude<ReturnType<typeof check>, string> = []
): ChatAnswer {
  const { db } = deps
  const lessonId = chat.id
  signal(db, lessonId, deps.now())
  const at = deps.now()
  const saved = db.transaction((tx) => {
    const entryId = tx
      .insert(entry)
      .values({
        lessonId,
        who: "learner",
        kind: "text",
        body: JSON.stringify(body),
        clientId: id,
        createdAt: at,
      })
      .returning({ id: entry.id })
      .get().id
    insertPictures(tx as unknown as Db, entryId, pictures)
    tx.update(subject)
      .set({ lastWorkedAt: at })
      .where(eq(subject.id, chat.subjectId))
      .run()
    return { entryId, turnId: addTurn(tx as unknown as Db, lessonId, at) }
  })
  launch(deps, lessonId, saved.turnId)
  wakeLesson(lessonId)
  return answered(deps, lessonId, { id: saved.entryId })
}

/** Stop names the turn it is about. */
export function stop(
  deps: ChatDeps,
  lessonId: string,
  callId: unknown
): ChatAnswer {
  if (!chatOf(deps.db, lessonId)) return refuse(404, "No such chat")
  const last = lastTurn(deps.db, lessonId)
  if (last && last.id === callId && last.state === "running")
    if (!stopTeacher(last.id, "stop")) {
      chats().waiting.delete(last.id)
      closeTurn(deps, lessonId, last.id, { kind: "stopped" })
    }
  return answered(deps, lessonId)
}

/** Try again: only for the chat's latest turn, and only when it failed. */
export function retry(
  deps: ChatDeps,
  lessonId: string,
  callId: unknown
): ChatAnswer {
  if (!chatOf(deps.db, lessonId)) return refuse(404, "No such chat")
  const last = lastTurn(deps.db, lessonId)
  if (last && last.id === callId && last.state === "failed") {
    signal(deps.db, lessonId, deps.now())
    launch(deps, lessonId, addTurn(deps.db, lessonId, deps.now()))
    wakeLesson(lessonId)
  }
  return answered(deps, lessonId)
}

/** The page says the learner is there. */
export function here(deps: ChatDeps, lessonId: string): ChatAnswer {
  if (!chatOf(deps.db, lessonId)) return refuse(404, "No such chat")
  signal(deps.db, lessonId, deps.now())
  return answered(deps, lessonId)
}

/** Names the subject; a name that is blank is ignored (D70). */
function setName(db: Db, subjectId: string, name: string): void {
  const clean = [...name.trim().replace(/\s+/g, " ")]
    .slice(0, MAX_NAME)
    .join("")
  if (!clean) return
  db.update(subject).set({ name: clean }).where(eq(subject.id, subjectId)).run()
}
