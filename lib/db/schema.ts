// Drizzle table definitions (§6). Times are epoch milliseconds (`*_at`),
// learning days are `YYYY-MM-DD` text (`*_day`), and content ids are text.
//
// No `import 'server-only'` here, unlike the rest of lib/db: drizzle-kit loads
// this file in plain Node, where that package throws. It holds no I/O.
import { sql } from "drizzle-orm"
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core"

import {
  ACTIVITY_KINDS,
  BUILD_ORIGINS,
  BUILD_STAGES,
  BUILD_STATES,
  TARGET_KINDS,
  MAX_GATE_ATTEMPTS,
  PAUSE_REASONS,
  STAGE_STATUSES,
  STEP_KINDS,
  STEP_STATUSES,
  type ActivityKind,
  type BuildOrigin,
  type BuildStage,
  type BuildState,
  type TargetKind,
  type PauseReason,
  type StageStatus,
  type StepKind,
  type StepStatus,
} from "../builder/types"
import { REGISTRATION_STATES, type RegistrationState } from "../chatgpt/state"
// Relative, not `@/`: these are values, and drizzle-kit resolves only relative
// imports. Type-only `@/` imports are erased before it runs.
import type {
  AttemptContext,
  Confidence,
  Grade,
  StoredLessonPosition,
  SelfMark,
  SessionKind,
  SessionMinutes,
  SessionPosition,
} from "@/lib/engine/types"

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
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    check("settings_one_row", sql`${t.id} = 1`),
    check(
      "settings_session_minutes",
      sql`${t.sessionMinutes} IN (10, 15, 20, 30)`
    ),
  ]
)

export const courseRequest = sqliteTable("course_request", {
  id: text("id").primaryKey(), // UUID
  text: text("text").notNull(),
  createdAt: ms("created_at").notNull(),
})

export const lessonProgress = sqliteTable(
  "lesson_progress",
  {
    courseId: text("course_id").notNull(),
    lessonId: text("lesson_id").notNull(),
    skipped: bool("skipped").notNull().default(false),
    position: text("position", {
      mode: "json",
    }).$type<StoredLessonPosition>(),
    recallText: text("recall_text"),
    recallTicked: text("recall_ticked", { mode: "json" }).$type<string[]>(),
    recallQueue: text("recall_queue", { mode: "json" }).$type<string[]>(),
    lastSessionId: text("last_session_id"),
    completedAt: ms("completed_at"),
    completedDay: text("completed_day"),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.lessonId] })]
)

export const guessAnswer = sqliteTable(
  "guess_answer",
  {
    courseId: text("course_id").notNull(),
    lessonId: text("lesson_id").notNull(),
    guessId: text("guess_id").notNull(),
    optionId: text("option_id").notNull(),
    answeredAt: ms("answered_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.lessonId, t.guessId] })]
)

export const attempt = sqliteTable(
  "attempt",
  {
    id: text("id").primaryKey(), // client UUID, so a re-sent event is idempotent
    sessionId: text("session_id").notNull(),
    context: text("context").$type<AttemptContext>().notNull(),
    courseId: text("course_id").notNull(),
    conceptId: text("concept_id"), // null for checkpoint
    exerciseId: text("exercise_id"), // null for a recall prompt
    response: text("response", { mode: "json" }).$type<unknown>(),
    correct: bool("correct"), // null when self-rated or self-marked
    confidence: text("confidence").$type<Confidence>(),
    selfMark: text("self_mark").$type<SelfMark>(),
    grade: text("grade").$type<Grade>(),
    isRetry: bool("is_retry").notNull().default(false),
    day: text("day").notNull(),
    answeredAt: ms("answered_at").notNull(),
  },
  (t) => [
    index("attempt_course_exercise").on(t.courseId, t.exerciseId),
    index("attempt_context_day").on(t.context, t.day),
    index("attempt_session").on(t.sessionId),
  ]
)

export const conceptSchedule = sqliteTable(
  "concept_schedule",
  {
    courseId: text("course_id").notNull(),
    conceptId: text("concept_id").notNull(),
    lessonDay: text("lesson_day").notNull(),
    dueDay: text("due_day").notNull(),
    intervalDays: integer("interval_days").notNull(),
    ease: real("ease").notNull(),
    lastEventDay: text("last_event_day").notNull(),
    laterDayReviews: integer("later_day_reviews").notNull().default(0),
    lastGrade: text("last_grade").$type<Grade>(),
    versionCursor: integer("version_cursor").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.courseId, t.conceptId] }),
    index("concept_schedule_due_day").on(t.dueDay),
  ]
)

export const answerNote = sqliteTable(
  "answer_note",
  {
    id: text("id").primaryKey(),
    courseId: text("course_id").notNull(),
    keyQuestionId: text("key_question_id").notNull(),
    lessonId: text("lesson_id"), // null when added on the Answers tab
    text: text("text").notNull(),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    index("answer_note_course_kq_created").on(
      t.courseId,
      t.keyQuestionId,
      t.createdAt
    ),
  ]
)

export const draft = sqliteTable("draft", {
  // `recall:<course>:<lesson>`, `short:<course>:<exercise>` or
  // `note:<course>:<lesson>:<kq>`
  key: text("key").primaryKey(),
  text: text("text").notNull(),
  updatedAt: ms("updated_at").notNull(),
})

/**
 * The player's last skip (§7.3): its event id, and the lesson it moved on to
 * with that lesson's progress row before the skip (null when it had none).
 */
export interface SkipUndo {
  skipEventId: string
  next: {
    lessonId: string
    before: typeof lessonProgress.$inferSelect | null
  } | null
}

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<SessionKind>().notNull(),
    minutes: integer("minutes").$type<SessionMinutes>().notNull(),
    courseId: text("course_id"), // null for a session without a target
    // The course whose page started it, to return there; null for Today (#28).
    fromCourseId: text("from_course_id"),
    reviewQueue: text("review_queue", { mode: "json" })
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'`),
    checkpointQueue: text("checkpoint_queue", { mode: "json" }).$type<
      string[]
    >(),
    position: text("position", { mode: "json" })
      .$type<SessionPosition>()
      .notNull(),
    lastEventId: text("last_event_id"),
    // What the player's last *Mark as skipped* moved on to, so its Undo can
    // put that lesson back as it was (§7.3).
    skipUndo: text("skip_undo", { mode: "json" }).$type<SkipUndo>(),
    activeMs: integer("active_ms").notNull().default(0),
    startedAt: ms("started_at").notNull(),
    endedAt: ms("ended_at"),
  },
  (t) => [
    // At most one open session (§6).
    uniqueIndex("session_one_open")
      .on(sql`(1)`)
      .where(sql`${t.endedAt} IS NULL`),
  ]
)

export const shownUpDay = sqliteTable("shown_up_day", {
  day: text("day").primaryKey(),
})

// ---------------------------------------------------------------------------
// v1.1: the ChatGPT connection (spec FR-001–FR-005). Tokens never live here:
// they are in protected files keyed by registration id, so a backup of this
// database carries no credentials (plan: Deployment and restore).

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

export const build = sqliteTable(
  "build",
  {
    id: text("id").primaryKey(), // UUID
    // Submission order: the queue runs in ascending `seq` (FR-008).
    seq: integer("seq").notNull(),
    requestId: text("request_id")
      .notNull()
      .references(() => courseRequest.id),
    origin: text("origin").$type<BuildOrigin>().notNull(),
    // The registration that started the build (FR-011, *Different account*).
    registrationId: text("registration_id").references(
      () => chatgptRegistration.id,
      { onDelete: "set null" }
    ),
    state: text("state").$type<BuildState>().notNull().default("queued"),
    stage: text("stage").$type<BuildStage>().notNull().default("key_questions"),
    pauseReason: text("pause_reason").$type<PauseReason>(),
    // When the learner asked to pause a *Building* build (v1.4 FR-005); the
    // build pauses before its next model call or source fetch.
    pauseRequestedAt: ms("pause_requested_at"),
    // The order the queue runs in (v1.4 FR-005): `seq` stays the order builds
    // were created in, **Continue** gives a build a new `queue_order` after
    // every other. Null for a build that ended before v1.4.
    queueOrder: integer("queue_order"),
    // The one-line *Not built* reason (FR-018).
    notBuiltReason: text("not_built_reason"),
    // The failed build this one starts over (FR-010). Cancelling it restores
    // that build's *Not built* outcome, because cancelled builds do not count.
    startOverOf: text("start_over_of"),
    // The published course, once *Done* (FR-020); a `lesson` or `checkpoint`
    // build has it from the start (v1.2 D13).
    courseId: text("course_id"),
    // What the build publishes, and the lesson or module id of a part (D13).
    targetKind: text("target_kind")
      .$type<TargetKind>()
      .notNull()
      .default("course"),
    targetId: text("target_id"),
    // Displayed progress in thousandths. Never decreases (FR-014; trigger).
    progress: integer("progress").notNull().default(0),
    createdAt: ms("created_at").notNull(),
    startedAt: ms("started_at"),
    // Last forward progress, for the 5-minute stall (FR-015).
    progressAt: ms("progress_at"),
    finishedAt: ms("finished_at"),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("build_seq").on(t.seq),
    uniqueIndex("build_queue_order")
      .on(t.queueOrder)
      .where(sql`${t.queueOrder} IS NOT NULL`),
    // At most one active build makes a request's course, and at most one
    // adds each lesson or checkpoint (v1.2 FR-004, D15).
    uniqueIndex("build_one_active_per_request")
      .on(t.requestId)
      .where(
        sql`${t.state} IN ('queued', 'building', 'paused') AND ${t.targetKind} IN ('course', 'outline')`
      ),
    uniqueIndex("build_one_active_per_part")
      .on(t.requestId, t.targetKind, t.targetId)
      .where(
        sql`${t.state} IN ('queued', 'building', 'paused') AND ${t.targetKind} IN ('lesson', 'checkpoint')`
      ),
    // One in-app build runs at a time (FR-008).
    uniqueIndex("build_one_running_in_app")
      .on(sql`(1)`)
      .where(sql`${t.state} = 'building' AND ${t.origin} = 'app'`),
    index("build_request").on(t.requestId),
    check("build_origin", oneOf(t.origin, BUILD_ORIGINS)),
    check("build_state", oneOf(t.state, BUILD_STATES)),
    check("build_stage", oneOf(t.stage, BUILD_STAGES)),
    check(
      "build_pause_reason",
      sql`(${t.state} = 'paused') = (${t.pauseReason} IS NOT NULL) AND (${t.pauseReason} IS NULL OR ${oneOf(t.pauseReason, PAUSE_REASONS)})`
    ),
    check(
      "build_not_built_reason",
      sql`(${t.state} = 'not_built') = (${t.notBuiltReason} IS NOT NULL)`
    ),
    check(
      "build_course",
      sql`${t.state} <> 'done' OR ${t.courseId} IS NOT NULL`
    ),
    // An ended build has a finish time, which orders its outcomes (§7.9).
    check(
      "build_finished",
      sql`(${t.state} IN ('done', 'not_built', 'cancelled')) = (${t.finishedAt} IS NOT NULL)`
    ),
    check("build_progress", sql`${t.progress} BETWEEN 0 AND 1000`),
    check("build_target_kind", oneOf(t.targetKind, TARGET_KINDS)),
    check(
      "build_target_id",
      sql`(${t.targetKind} IN ('lesson', 'checkpoint')) = (${t.targetId} IS NOT NULL)`
    ),
  ]
)

/** Each build has a row for every stage (FR-017, FR-018). */
export const buildStage = sqliteTable(
  "build_stage",
  {
    buildId: text("build_id")
      .notNull()
      .references(() => build.id, { onDelete: "cascade" }),
    stage: text("stage").$type<BuildStage>().notNull(),
    status: text("status").$type<StageStatus>().notNull().default("waiting"),
    // Gate attempts started, including the first (FR-018).
    attempts: integer("attempts").notNull().default(0),
    // What the stage produced, shown once it passes (FR-015).
    result: text("result", { mode: "json" }).$type<unknown>(),
    startedAt: ms("started_at"),
    endedAt: ms("ended_at"),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.buildId, t.stage] }),
    check("build_stage_stage", oneOf(t.stage, BUILD_STAGES)),
    check("build_stage_status", oneOf(t.status, STAGE_STATUSES)),
    check(
      "build_stage_attempts",
      sql`${t.attempts} BETWEEN 0 AND ${sql.raw(String(MAX_GATE_ATTEMPTS))}`
    ),
  ]
)

/**
 * The durable checkpoint: one row per model request or tool use (FR-019). A
 * step's result and the conversation state to continue from commit together
 * with its activity entry, so recovery repeats at most the step still
 * *Running* (FR-013).
 */
export const buildStep = sqliteTable(
  "build_step",
  {
    buildId: text("build_id")
      .notNull()
      .references(() => build.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(), // 1, 2, … within the build
    stage: text("stage").$type<BuildStage>().notNull(),
    attempt: integer("attempt").notNull(), // the gate attempt it belongs to
    kind: text("kind").$type<StepKind>().notNull(),
    name: text("name").notNull(), // the tool or the model task
    status: text("status").$type<StepStatus>().notNull().default("running"),
    // Times started; an interrupted step repeats automatically once (plan).
    tries: integer("tries").notNull().default(1),
    // Explicit input history and tool state to replay or continue from.
    state: text("state", { mode: "json" }).$type<unknown>(),
    result: text("result", { mode: "json" }).$type<unknown>(),
    // A model step's token usage as the provider reported it (T014).
    usage: text("usage", { mode: "json" }).$type<Record<string, unknown>>(),
    // The model that answered a model step (T015).
    model: text("model"),
    startedAt: ms("started_at").notNull(),
    committedAt: ms("committed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.buildId, t.seq] }),
    check("build_step_stage", oneOf(t.stage, BUILD_STAGES)),
    check("build_step_kind", oneOf(t.kind, STEP_KINDS)),
    check("build_step_status", oneOf(t.status, STEP_STATUSES)),
    check(
      "build_step_committed",
      sql`(${t.status} = 'committed') = (${t.committedAt} IS NOT NULL)`
    ),
  ]
)

/**
 * The activity log, in plain language, never with credentials or account
 * identifiers (FR-015). Append-only.
 */
export const buildActivity = sqliteTable(
  "build_activity",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    buildId: text("build_id")
      .notNull()
      .references(() => build.id, { onDelete: "cascade" }),
    at: ms("at").notNull(),
    stage: text("stage").$type<BuildStage>(),
    stepSeq: integer("step_seq"),
    kind: text("kind").$type<ActivityKind>().notNull(),
    message: text("message").notNull(),
  },
  (t) => [
    index("build_activity_build").on(t.buildId, t.id),
    check("build_activity_kind", oneOf(t.kind, ACTIVITY_KINDS)),
  ]
)

/** What a shell notice reports (spec FR-014). */
export const NOTICE_KINDS = ["paused", "done", "not_built"] as const
export type NoticeKind = (typeof NOTICE_KINDS)[number]

/**
 * A pending shell notice for an in-app build that paused, published or ended
 * as *Not built* (FR-014). A trigger in migration 0005 adds one in the same
 * transaction as the state change, so no path that changes a build can miss
 * it. Notices survive leaving the shell and are shown once across tabs: a
 * stream claims a notice before sending it, the tab acknowledges it once
 * shown, and a claim the tab never acknowledged is released (plan: Live
 * progress and notices).
 */
export const buildNotice = sqliteTable(
  "build_notice",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    buildId: text("build_id")
      .notNull()
      .references(() => build.id, { onDelete: "cascade" }),
    kind: text("kind").$type<NoticeKind>().notNull(),
    // The reason a *Paused* notice reports. A notice whose build has since
    // left that pause is stale and never shown.
    pauseReason: text("pause_reason").$type<PauseReason>(),
    createdAt: ms("created_at").notNull(),
    // The event stream that is showing it, and when it claimed it.
    claimedBy: text("claimed_by"),
    claimedAt: ms("claimed_at"),
    // A tab showed it, or it went stale: it is never sent again.
    shownAt: ms("shown_at"),
  },
  (t) => [
    index("build_notice_pending")
      .on(t.id)
      .where(sql`${t.shownAt} IS NULL`),
    check("build_notice_kind", oneOf(t.kind, NOTICE_KINDS)),
    check(
      "build_notice_pause_reason",
      sql`(${t.kind} = 'paused') = (${t.pauseReason} IS NOT NULL)`
    ),
  ]
)

// ---------------------------------------------------------------------------
// v2: a subject, its lessons and the tutor's pages (plan: Data). Nothing here
// refers to the course tables, which go at T011/T012.

export const LESSON_FAILURES = [
  "usage_limit",
  "cannot_use",
  "could_not_finish",
] as const
export type LessonFailure = (typeof LESSON_FAILURES)[number]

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
    failure: text("failure").$type<LessonFailure>(),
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
