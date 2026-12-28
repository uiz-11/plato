// Drizzle table definitions (§6). Times are epoch milliseconds (`*_at`),
// learning days are `YYYY-MM-DD` text (`*_day`), and content ids are text.
//
// No `import 'server-only'` here, unlike the rest of lib/db: drizzle-kit loads
// this file in plain Node, where that package throws. It holds no I/O.
import { sql } from "drizzle-orm"
import {
  blob,
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core"

import { LANGUAGES, type Language } from "../words/languages"
// Relative, not `@/`: these are values, and drizzle-kit resolves only relative
// imports. Type-only `@/` imports are erased before it runs.
import type { Grade, SessionMinutes } from "@/lib/engine/types"

const ms = (name: string) => integer(name)
const bool = (name: string) => integer(name, { mode: "boolean" })

/** `col IN ('a', 'b')` for a CHECK, from one of the shared value lists. */
const oneOf = (col: unknown, values: readonly string[]) =>
  sql`${col} IN (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`

// One row, id 1, seeded by migration 0001 with the defaults.
export const settings = sqliteTable(
  "settings",
  {
    id: integer("id").primaryKey(),
    sessionMinutes: integer("session_minutes")
      .$type<SessionMinutes>()
      .notNull()
      .default(15),
    hideTimer: bool("hide_timer").notNull().default(false),
    // v2.1 D7: the language of every word Plato shows.
    language: text("language").$type<Language>().notNull().default("en"),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    check("settings_one_row", sql`${t.id} = 1`),
    check(
      "settings_session_minutes",
      sql`${t.sessionMinutes} IN (10, 15, 20, 30)`
    ),
    check("settings_language", oneOf(t.language, LANGUAGES)),
  ]
)

// ---------------------------------------------------------------------------
// v1.1: the ChatGPT connection (spec FR-001–FR-005). Tokens never live here:
// they are in protected files keyed by registration id, so a backup of this
// database carries no credentials (plan: Deployment and restore).

const REGISTRATION_STATES = [
  "ready",
  "needs_reconnecting",
  "not_eligible",
] as const
type RegistrationState = (typeof REGISTRATION_STATES)[number]

/** A saved account and workspace sign-in. The learner can keep several. */
export const chatgptRegistration = sqliteTable(
  "chatgpt_registration",
  {
    id: text("id").primaryKey(), // UUID; names the credential file
    clientId: text("client_id").notNull(), // the issued `oaiapp_…` client ID
    // The ID token's `sub`. It names the person, not the workspace: OpenAI
    // binds each issued client ID to one user and the workspace chosen at
    // registration, and ID tokens carry no workspace claim. So the client ID
    // is the registration's identity, and a reauthorization must return the
    // same `sub` (research: Authorization).
    subject: text("subject").notNull(),
    // From the validated ID token, for the account picker and `login_hint`.
    email: text("email"),
    name: text("name"),
    state: text("state").$type<RegistrationState>().notNull().default("ready"),
    // The grant includes `chatgpt.tokens.use.direct` (spec US1, scenario 2).
    planUsage: bool("plan_usage").notNull().default(false),
    // An observed usage limit (FR-011). Kept across reconnects and cancelled
    // builds; only the learner's Continue clears it.
    usageLimitedAt: ms("usage_limited_at"),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    // One registration per issued client, that is per verified identity and
    // workspace binding (plan).
    uniqueIndex("chatgpt_registration_client").on(t.clientId),
    check("chatgpt_registration_state", oneOf(t.state, REGISTRATION_STATES)),
  ]
)

// One row, id 1, seeded by migration 0003.
export const chatgptConnection = sqliteTable(
  "chatgpt_connection",
  {
    id: integer("id").primaryKey(),
    // `urn:uuid:<v4>`, created before this host's first sign-in. A server
    // install keeps its own when a session is transferred to it.
    hostId: text("host_id"),
    // The one active account and workspace (FR-001). Null is *Not connected*.
    activeRegistrationId: text("active_registration_id").references(
      () => chatgptRegistration.id,
      { onDelete: "set null" }
    ),
    // The plan-usage offer was shown on a shell visit (FR-005).
    offerSeenAt: ms("offer_seen_at"),
    // Plan usage was first enabled; its notice shows until dismissed, once
    // (FR-005, SC-001).
    planUsageFirstEnabledAt: ms("plan_usage_first_enabled_at"),
    planNoticeDismissedAt: ms("plan_notice_dismissed_at"),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [check("chatgpt_connection_one_row", sql`${t.id} = 1`)]
)

// ---------------------------------------------------------------------------
// v1.1: builds and their checkpoints (spec FR-008–FR-019). Every build runs
// in the app; v1.5's migration 0011 deleted the last builds of other origins.

// ---------------------------------------------------------------------------
// v2: a subject, its lessons and the tutor's pages (plan: Data). Nothing here
// refers to the course tables, which go at T011/T012.

export const LESSON_FAILURES = [
  "usage_limit",
  "cannot_use",
  "could_not_finish",
] as const
export type LessonFailure = (typeof LESSON_FAILURES)[number]

/** Why a chat's turn failed (v3 plan: Failures). */
export type ChatFailure =
  "usage_limit" | "signed_out" | "could_not_reply" | "could_not_finish"

export const ENTRY_KINDS = ["text", "question", "diagram", "outline"] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const TURN_STATES = ["running", "done", "failed", "stopped"] as const
export type TurnState = (typeof TURN_STATES)[number]

export const subject = sqliteTable("subject", {
  id: text("id").primaryKey(), // UUID
  // Null until the tutor names it: Today says "New subject".
  name: text("name"),
  lessonMinutes: integer("lesson_minutes"),
  leftOut: text("left_out").notNull().default(""),
  createdAt: ms("created_at").notNull(),
  lastWorkedAt: ms("last_worked_at").notNull(),
})

/** A point of the outline, with the review schedule of `concept_schedule`. */
export const point = sqliteTable(
  "point",
  {
    id: text("id").primaryKey(), // UUID
    subjectId: text("subject_id")
      .notNull()
      .references(() => subject.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    // The learning day the note was saved with the mark; null if not taught.
    taughtDay: text("taught_day"),
    lessonDay: text("lesson_day"),
    dueDay: text("due_day"),
    intervalDays: integer("interval_days"),
    ease: real("ease"),
    lastEventDay: text("last_event_day"),
    laterDayReviews: integer("later_day_reviews").notNull().default(0),
    lastGrade: text("last_grade").$type<Grade>(),
  },
  (t) => [
    uniqueIndex("point_position").on(t.subjectId, t.position),
    index("point_due_day").on(t.dueDay),
  ]
)

export const lesson = sqliteTable(
  "lesson",
  {
    id: text("id").primaryKey(), // UUID
    subjectId: text("subject_id")
      .notNull()
      .references(() => subject.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title"),
    // Null while the lesson is in its meeting.
    agreedAt: ms("agreed_at"),
    // The facts and cautions the tutor is given (JSON), null if none.
    material: text("material"),
    // The three times that give ready, open and ended.
    startedAt: ms("started_at"),
    closedAt: ms("closed_at"),
    endedAt: ms("ended_at"),
    // The last entry on the page when the lesson began (its agreement, or Start in
    // a prepared lesson): the learner's messages after it count towards the limit.
    startEntryId: integer("start_entry_id").notNull().default(0),
    // Set once, when the learner's message that reaches the limit is taken (D91):
    // that message's turn, and the follow-ups and retries of it, are the last.
    finalTurn: integer("final_turn", { mode: "boolean" })
      .notNull()
      .default(false),
    // Time the learner was there, in ms, and when they last were.
    hereMs: integer("here_ms").notNull().default(0),
    lastHereAt: ms("last_here_at"),
    // Why the last call failed; null when it did not.
    failure: text("failure").$type<LessonFailure>(),
    // The work after the lesson (D103): how many runs were cut off, when a run
    // began in a process that may be dead, and why the work stopped.
    // The two memory texts as they were when the lesson began (D65): a change
    // the learner saves meanwhile counts from the next lesson. JSON, null before.
    memoryCopy: text("memory_copy"),
    afterRuns: integer("after_runs").notNull().default(0),
    afterRunningAt: ms("after_running_at"),
    afterFailure: text("after_failure").$type<LessonFailure>(),
    // Preparing (D115): when it ended, runs cut off, when a run began, why it
    // stopped, the pages the search chose, and the tokens its calls used.
    preparedAt: ms("prepared_at"),
    prepareRuns: integer("prepare_runs").notNull().default(0),
    prepareRunningAt: ms("prepare_running_at"),
    prepareFailure: text("prepare_failure").$type<LessonFailure>(),
    preparePages: text("prepare_pages"), // JSON
    prepareTokens: integer("prepare_tokens").notNull().default(0),
    // A request has carried the material (D126).
    materialGiven: integer("material_given", { mode: "boolean" })
      .notNull()
      .default(false),
    noteSavedAt: ms("note_saved_at"),
    note: text("note"), // JSON
    createdAt: ms("created_at").notNull(),
    // v3: the teacher's session. A row that has one is a chat, not a lesson.
    sessionId: text("session_id"),
    // v3.3: the chat's last entry that is dealt with, for its note (D4).
    notedEntryId: integer("noted_entry_id").notNull().default(0),
  },
  (t) => [
    uniqueIndex("lesson_number").on(t.subjectId, t.number),
    // One lesson per subject that has not ended (FR-008).
    uniqueIndex("lesson_one_unended")
      .on(t.subjectId)
      .where(sql`${t.endedAt} IS NULL`),
    check(
      "lesson_failure",
      sql`${t.failure} IS NULL OR ${t.failure} IN ('usage_limit', 'cannot_use', 'could_not_finish')`
    ),
  ]
)

// v3.3: a review in the chat Reviews, from **Start** until it is over (D2).
export const review = sqliteTable(
  "review",
  {
    id: text("id").primaryKey(), // UUID
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lesson.id, { onDelete: "cascade" }),
    // Where it begins in the chat.
    firstEntryId: integer("first_entry_id").notNull(),
    beganAt: ms("began_at").notNull(),
    // Its last message; null until there is one.
    lastEntryId: integer("last_entry_id"),
    // Null while it runs.
    endedAt: ms("ended_at"),
  },
  (t) => [
    // One review runs at a time.
    uniqueIndex("review_one_running")
      .on(t.lessonId)
      .where(sql`${t.endedAt} IS NULL`),
  ]
)

// v3.3: a note for the teacher, saved here first and then written as a file.
export const lessonNote = sqliteTable("lesson_note", {
  id: text("id").primaryKey(), // UUID
  subjectId: text("subject_id")
    .notNull()
    .references(() => subject.id, { onDelete: "cascade" }),
  review: bool("review").notNull(),
  // Null for a review, and for a subject without a name.
  subjectName: text("subject_name"),
  firstAt: ms("first_at").notNull(),
  lastAt: ms("last_at").notNull(),
  // The learner's last message has no complete answer.
  unanswered: bool("unanswered").notNull(),
  // Null until the file is there.
  writtenAt: ms("written_at"),
})

/** One call to the model. Its id is what Stop and Try again name. */
export const turn = sqliteTable(
  "turn",
  {
    id: text("id").primaryKey(), // UUID
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lesson.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    // The last entry on the page when the call began, so a later read puts
    // the call's items after the learner's words that it answers.
    afterEntryId: integer("after_entry_id").notNull().default(0),
    state: text("state").$type<TurnState>().notNull().default("running"),
    // Output items as they finished (JSON), what the next call is given.
    output: text("output"),
    // The points the turn completed (JSON array of point ids).
    taught: text("taught"),
    // Pieces refused, with why (JSON).
    refused: text("refused"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    firstPieceMs: integer("first_piece_ms"),
    failure: text("failure").$type<LessonFailure | ChatFailure>(),
    // When usage returns, if Claude said so (v3 FR-008).
    resetsAt: ms("resets_at"),
    reason: text("reason"),
    startedAt: ms("started_at").notNull(),
    endedAt: ms("ended_at"),
  },
  (t) => [
    uniqueIndex("turn_seq").on(t.lessonId, t.seq),
    // A lesson has one call at a time.
    uniqueIndex("turn_one_running")
      .on(t.lessonId)
      .where(sql`${t.state} = 'running'`),
    check("turn_state", oneOf(t.state, TURN_STATES)),
  ]
)

export const LOOKUP_KINDS = ["write", "kept", "search", "page", "keep"] as const
export type LookupKind = (typeof LOOKUP_KINDS)[number]

export const LOOKUP_OUTCOMES = [
  "ok",
  "failed",
  "refused",
  "refused_room",
] as const
export type LookupOutcome = (typeof LOOKUP_OUTCOMES)[number]

/**
 * What a turn's steps did: each lookup, and one `write` row for a step that
 * asked for none (v2.4 plan: The record; decisions D9). No page text and no
 * search result is kept here.
 */
export const lookup = sqliteTable(
  "lookup",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    turnId: text("turn_id")
      .notNull()
      .references(() => turn.id, { onDelete: "cascade" }),
    step: integer("step").notNull(),
    kind: text("kind").$type<LookupKind>().notNull(),
    // The query, or the address asked for.
    query: text("query").notNull().default(""),
    // Null while it runs.
    outcome: text("outcome").$type<LookupOutcome>(),
    // A fixed word.
    reason: text("reason"),
    startedAt: ms("started_at").notNull(),
    endedAt: ms("ended_at"),
  },
  (t) => [
    index("lookup_turn").on(t.turnId),
    check("lookup_kind", oneOf(t.kind, LOOKUP_KINDS)),
    check("lookup_outcome", oneOf(t.outcome, LOOKUP_OUTCOMES)),
  ]
)

/** One thing on the page, in order. Rows are only added (plan: Data). */
export const entry = sqliteTable(
  "entry",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    lessonId: text("lesson_id")
      .notNull()
      .references(() => lesson.id, { onDelete: "cascade" }),
    who: text("who").$type<"tutor" | "learner">().notNull(),
    kind: text("kind").$type<EntryKind>().notNull(),
    body: text("body").notNull(), // JSON of the checked piece, or the words
    pointId: text("point_id"),
    // The page's id for the learner's message; the same one saves nothing twice.
    clientId: text("client_id"),
    turnId: text("turn_id").references(() => turn.id, { onDelete: "cascade" }),
    createdAt: ms("created_at").notNull(),
  },
  (t) => [
    index("entry_lesson").on(t.lessonId, t.id),
    uniqueIndex("entry_client").on(t.lessonId, t.clientId),
    check("entry_who", sql`${t.who} IN ('tutor', 'learner')`),
    check("entry_kind", oneOf(t.kind, ENTRY_KINDS)),
  ]
)

/** The pictures of a chat's messages (v3 D85). */
export const picture = sqliteTable(
  "picture",
  {
    // Never used twice: an old address never shows another picture.
    id: integer("id").primaryKey({ autoIncrement: true }),
    entryId: integer("entry_id")
      .notNull()
      .references(() => entry.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    type: text("type").$type<"image/jpeg" | "image/png">().notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    small: blob("small", { mode: "buffer" }).notNull(), // JPEG
    data: blob("data", { mode: "buffer" }).notNull(),
  },
  (t) => [
    uniqueIndex("picture_place").on(t.entryId, t.position),
    check("picture_position", sql`${t.position} BETWEEN 0 AND 3`),
    check("picture_type", sql`${t.type} IN ('image/jpeg', 'image/png')`),
  ]
)

export const source = sqliteTable(
  "source",
  {
    id: text("id").primaryKey(), // UUID
    subjectId: text("subject_id")
      .notNull()
      .references(() => subject.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title").notNull(),
    text: text("text").notNull(),
    passages: text("passages"), // JSON, the passages used
    fetchedAt: ms("fetched_at").notNull(),
  },
  (t) => [uniqueIndex("source_url").on(t.subjectId, t.url)]
)

/** Two rows: what is known about the learner, and the tutor's own notes. */
export const tutorMemory = sqliteTable(
  "tutor_memory",
  {
    kind: text("kind").$type<"learner" | "notes">().primaryKey(),
    text: text("text").notNull().default(""),
    // The lines the tutor wrote (JSON array of strings); it may replace only these.
    tutorLines: text("tutor_lines").notNull().default("[]"),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [check("tutor_memory_kind", sql`${t.kind} IN ('learner', 'notes')`)]
)
