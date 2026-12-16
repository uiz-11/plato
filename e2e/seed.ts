import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"

import Database from "better-sqlite3"

import { addDays, learningDay } from "../lib/engine/day"

// Seeds learner progress straight into the e2e server's SQLite file, so a
// spec can put Today into any state (WF-A2). The server reads progress on
// every request, so a seed shows on the next page load. Content comes from
// the fixture courses (§10.2).

export const ENC = {
  id: "how-encryption-works",
  title: "How encryption keeps secrets",
  lessons: [
    "symmetric-ciphers",
    "hash-functions",
    "key-exchange",
    "signatures",
  ],
  firstLessonConcepts: ["c-shared-key", "c-kerckhoffs", "c-key-length"],
  checkpoints: [
    "x-secrets-key",
    "x-secrets-bits",
    "x-secrets-vendor",
    "x-secrets-download",
    "x-secrets-spot",
    "x-secrets-short",
    "x-public-clock",
    "x-public-bob",
    "x-public-eavesdrop",
    "x-public-spot",
    "x-public-quantum",
    "x-public-padlock",
  ],
}

export const LEAP = {
  id: "leap-years",
  title: "Why leap years exist",
  lessons: ["leap-rule"],
  concepts: ["c-tropical-year", "c-julian", "c-gregorian-rule"],
  checkpoints: ["x-leap-2100", "x-leap-drift", "x-leap-julian", "x-leap-why"],
}

type Course = { id: string; lessons: string[]; checkpoints: string[] }

/** The server's learning day, `offset` days from today (UTC, test clock at 0). */
export function day(offset = 0): string {
  return addDays(learningDay(Date.now(), "UTC"), offset)
}

/**
 * Epoch ms at noon UTC on `day(offset)`, but never later than now, so a row
 * seeded for today is not in the server's future.
 */
const at = (offset: number) =>
  Math.min(Date.parse(`${day(offset)}T12:00:00Z`), Date.now())

export class Seed {
  private db: Database.Database
  private lastNoteAt = 0

  constructor(private readonly path = process.env.PLATO_E2E_DB_PATH!) {
    this.db = new Database(path, { fileMustExist: true })
    this.db.pragma("busy_timeout = 5000")
  }

  close() {
    this.db.close()
  }

  /**
   * Clears all progress, requests and courses the app built, and sets the
   * length back to 15.
   */
  reset(): this {
    // The server's PLATO_BUILT_DIR (playwright.config.ts).
    rmSync(`${this.path}.built`, { recursive: true, force: true })
    this.db.exec(`
      DELETE FROM lesson_progress;
      DELETE FROM guess_answer;
      DELETE FROM attempt;
      DELETE FROM concept_schedule;
      DELETE FROM answer_note;
      DELETE FROM draft;
      DELETE FROM session;
      DELETE FROM shown_up_day;
      DELETE FROM build_notice;
      DELETE FROM build_activity;
      DELETE FROM build_step;
      DELETE FROM build_stage;
      DELETE FROM build;
      DELETE FROM course_request;
      UPDATE settings SET session_minutes = 15, hide_timer = 0;
    `)
    return this.chatgpt({ offerSeen: true })
  }

  /**
   * Forgets every ChatGPT account (T005). Specs other than the connection's
   * keep the first-visit offer answered, so it never covers their pages.
   */
  /** Saved ChatGPT registrations. */
  chatgptRegistrations(): number {
    return (
      this.db
        .prepare("SELECT count(*) AS n FROM chatgpt_registration")
        .get() as {
        n: number
      }
    ).n
  }

  chatgpt({ offerSeen }: { offerSeen: boolean }): this {
    this.db.exec(`
      UPDATE chatgpt_connection SET
        active_registration_id = NULL,
        offer_seen_at = ${offerSeen ? Date.now() : "NULL"},
        plan_usage_first_enabled_at = NULL,
        plan_notice_dismissed_at = NULL;
      DELETE FROM chatgpt_registration;
    `)
    return this
  }

  /** Puts the saved ChatGPT accounts in a state, as ChatGPT's answers do. */
  chatgptState(
    state: "ready" | "needs_reconnecting" | "not_eligible",
    planUsage = true
  ): this {
    this.db
      .prepare("UPDATE chatgpt_registration SET state = ?, plan_usage = ?")
      .run(state, planUsage ? 1 : 0)
    return this
  }

  shownUp(offset: number): this {
    this.db
      .prepare("INSERT OR IGNORE INTO shown_up_day (day) VALUES (?)")
      .run(day(offset))
    return this
  }

  /** A course request made `minutesAgo` minutes ago. */
  request(id: string, text: string, minutesAgo = 0): this {
    this.db
      .prepare(
        "INSERT INTO course_request (id, text, created_at) VALUES (?, ?, ?)"
      )
      .run(id, text, Date.now() - minutesAgo * 60_000)
    return this
  }

  /**
   * An in-app build of `requestId` (T008), as the runner would leave it.
   * It is inserted queued, then moved to `state` by an update, so the
   * database records the shell notice a real pause or ending does. A
   * *Paused* build here waits for Continue or has no account, so the
   * server's runner leaves it alone, as it does every build behind it.
   */
  build(
    id: string,
    requestId: string,
    opts: {
      state: "queued" | "paused" | "done" | "not_built"
      stage?: string
      pauseReason?: string
      notBuiltReason?: string
      courseId?: string
      /** Stages before `stage` passed; `stage` has this status. */
      stageStatus?: string
      attempts?: number
      activity?: string[]
      minutesAgo?: number
      /** An outline build (v1.2), not a pre-v1.2 whole-course one. */
      targetKind?: "course" | "outline"
      /** Results of passed stages, over the default Key questions one. */
      results?: Record<string, unknown>
      /** The build it starts over or rebuilds. */
      startOverOf?: string
      /**
       * An outline build keeps its files in its workspace, which a rebuild
       * copies to keep passed steps (D61); false for one whose files are gone.
       */
      workspace?: boolean
    }
  ): this {
    // Workspaces outlive `reset`, so one whose files are gone is removed.
    const workspace = join(dirname(this.path), "builds", id)
    if (opts.targetKind === "outline" && opts.workspace !== false)
      mkdirSync(workspace, { recursive: true })
    else rmSync(workspace, { recursive: true, force: true })
    const stages = [
      "key_questions",
      "scope",
      "research",
      "write",
      "check",
      "publish",
    ]
    const stage = opts.stage ?? "key_questions"
    const t = Date.now() - (opts.minutesAgo ?? 10) * 60_000
    const seq =
      (
        this.db.prepare("SELECT max(seq) AS n FROM build").get() as {
          n: number | null
        }
      ).n ?? 0
    this.db
      .prepare(
        `INSERT INTO build (id, seq, request_id, origin, target_kind, state,
           stage, progress, created_at, started_at, progress_at, updated_at)
         VALUES (?, ?, ?, 'app', ?, 'queued', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        seq + 1,
        requestId,
        opts.targetKind ?? "course",
        stage,
        stages.indexOf(stage) * 166,
        t,
        opts.state === "queued" ? null : t,
        t,
        t
      )
    const insert = this.db.prepare(
      `INSERT INTO build_stage (build_id, stage, status, attempts, result, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    for (const [i, s] of stages.entries()) {
      const before = i < stages.indexOf(stage)
      const at = s === stage
      insert.run(
        id,
        s,
        before
          ? "passed"
          : at && opts.state !== "queued"
            ? (opts.stageStatus ??
              { paused: "paused", done: "passed", not_built: "failed" }[
                opts.state
              ])
            : "waiting",
        before ? 1 : at && opts.state !== "queued" ? (opts.attempts ?? 1) : 0,
        before && opts.results?.[s] !== undefined
          ? JSON.stringify(opts.results[s])
          : before && s === "key_questions"
            ? JSON.stringify({ questions: ["Q1?", "Q2?", "Q3?"], policies: [] })
            : null,
        t
      )
    }
    if (opts.startOverOf)
      this.db
        .prepare("UPDATE build SET start_over_of = ? WHERE id = ?")
        .run(opts.startOverOf, id)
    for (const [i, message] of (opts.activity ?? []).entries())
      this.db
        .prepare(
          `INSERT INTO build_activity (build_id, at, stage, kind, message)
           VALUES (?, ?, ?, 'status', ?)`
        )
        .run(id, t + i * 1000, stage, message)
    if (opts.state !== "queued")
      this.db
        .prepare(
          `UPDATE build SET state = ?, pause_reason = ?, not_built_reason = ?,
             course_id = ?, finished_at = ?, updated_at = ? WHERE id = ?`
        )
        .run(
          opts.state,
          opts.pauseReason ?? null,
          opts.notBuiltReason ?? null,
          opts.courseId ?? null,
          opts.state === "done" || opts.state === "not_built" ? t : null,
          t,
          id
        )
    return this
  }

  /**
   * A queued build of one lesson or checkpoint of `courseId` (v1.2 D13). The
   * server's runner takes it like any build (D38): hold the queue in front of
   * it to keep it queued.
   */
  partBuild(
    id: string,
    requestId: string,
    courseId: string,
    targetKind: "lesson" | "checkpoint",
    targetId: string,
    notBuiltReason?: string
  ): this {
    this.build(id, requestId, {
      state: notBuiltReason ? "not_built" : "queued",
      stage: "write",
      notBuiltReason,
    })
    this.db
      .prepare(
        "UPDATE build SET course_id = ?, target_kind = ?, target_id = ? WHERE id = ?"
      )
      .run(courseId, targetKind, targetId, id)
    return this
  }

  /** Makes a seeded build a lesson or checkpoint build of `courseId`. */
  asPart(
    id: string,
    courseId: string,
    targetKind: "lesson" | "checkpoint",
    targetId: string
  ): this {
    this.db
      .prepare(
        "UPDATE build SET course_id = ?, target_kind = ?, target_id = ? WHERE id = ?"
      )
      .run(courseId, targetKind, targetId, id)
    return this
  }

  /**
   * A build paused until the learner continues it, at the front of the queue:
   * the server's runner leaves it and every build behind it alone, so a part
   * build queued after it stays queued.
   */
  holdQueue(): this {
    return this.request("r-hold", "Held request").build("b-hold", "r-hold", {
      state: "paused",
      pauseReason: "interrupted",
    })
  }

  /**
   * A build paused for the usage limit at the front of the queue, and one
   * queued behind it (`b-mrna`, `b-stoic`).
   */
  buildQueue(): this {
    return this.request("r-mrna", "How mRNA vaccines work", 30)
      .request("r-stoic", "Stoic philosophy for mornings", 20)
      .build("b-mrna", "r-mrna", {
        state: "paused",
        stage: "research",
        pauseReason: "usage_limit",
        activity: ["Found 9 sources", "Paused: the usage limit was reached"],
        minutesAgo: 22,
      })
      .build("b-stoic", "r-stoic", { state: "queued" })
  }

  /** In-app builds in the order they were created, with their request. */
  builds(): {
    id: string
    text: string
    state: string
    pause_reason: string | null
  }[] {
    return this.db
      .prepare(
        `SELECT b.id, r.text, b.state, b.pause_reason FROM build b
           JOIN course_request r ON r.id = b.request_id
         WHERE b.origin = 'app' ORDER BY b.seq`
      )
      .all() as {
      id: string
      text: string
      state: string
      pause_reason: string | null
    }[]
  }

  /** A build the runner is running now, as the page showed it. */
  running(id: string): this {
    this.db
      .prepare(
        `UPDATE build SET state = 'building', pause_reason = NULL,
           updated_at = ? WHERE id = ?`
      )
      .run(Date.now(), id)
    this.db
      .prepare(
        `UPDATE build_stage SET status = 'running'
           WHERE build_id = ? AND stage = (SELECT stage FROM build WHERE id = ?)`
      )
      .run(id, id)
    return this
  }

  /** A paused build's failed ending while a page is open (v1.6 T009). */
  fail(id: string, stage: string, reason: string): this {
    this.db
      .prepare(
        `UPDATE build_stage SET status = 'failed'
           WHERE build_id = ? AND stage = ?`
      )
      .run(id, stage)
    this.db
      .prepare(
        `UPDATE build SET state = 'not_built', pause_reason = NULL,
           not_built_reason = ?, finished_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(reason, Date.now(), Date.now(), id)
    return this
  }

  /** Every build and stage row, to prove an action wrote nothing. */
  buildRows(): string {
    return JSON.stringify(
      this.db
        .prepare(
          `SELECT b.id, b.state, b.stage, s.stage AS s, s.status, s.attempts
             FROM build b JOIN build_stage s ON s.build_id = b.id
           ORDER BY b.seq, s.stage`
        )
        .all()
    )
  }

  /**
   * Queues a seeded build again, its stages as they were, as *Continue
   * build* or *Rebuild from a step…* from a later step leave it (v1.5 T006):
   * a queued build that has started a step. Hold the queue in front of it.
   */
  requeue(id: string): this {
    this.db
      .prepare(
        `UPDATE build SET state = 'queued', pause_reason = NULL,
           finished_at = NULL, updated_at = ? WHERE id = ?`
      )
      .run(Date.now(), id)
    return this
  }

  /** A request's saved text. */
  requestText(id: string): string | undefined {
    return (
      this.db
        .prepare("SELECT text FROM course_request WHERE id = ?")
        .get(id) as { text: string } | undefined
    )?.text
  }

  /** Ends a seeded build as cancelled, as another tab's Cancel would. */
  cancelBuild(id: string): this {
    this.db
      .prepare(
        `UPDATE build SET state = 'cancelled', pause_reason = NULL,
           finished_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(Date.now(), Date.now(), id)
    return this
  }

  /**
   * Shows a seeded build as *Building* (v1.4 T012), its current stage
   * running. Hold the queue in front of it so the runner leaves it alone.
   */
  setBuildState(id: string, state: "building"): this {
    const t = Date.now()
    this.db
      .prepare(
        "UPDATE build SET state = ?, started_at = ?, progress_at = ?, updated_at = ? WHERE id = ?"
      )
      .run(state, t, t, t, id)
    this.db
      .prepare(
        "UPDATE build_stage SET status = 'running', attempts = 1 WHERE build_id = ? AND stage = (SELECT stage FROM build WHERE id = ?)"
      )
      .run(id, id)
    return this
  }

  /** Ends every open session, so a new one can be seeded (one is open at most). */
  endOpenSessions(): this {
    this.db
      .prepare("UPDATE session SET ended_at = ? WHERE ended_at IS NULL")
      .run(Date.now())
    return this
  }

  /** Marks every pending shell notice shown. */
  noticesShown(): this {
    this.db.exec("UPDATE build_notice SET shown_at = 1 WHERE shown_at IS NULL")
    return this
  }

  /** Completes `lessonId` on `day(offset)`. */
  completeLesson(courseId: string, lessonId: string, offset: number): this {
    this.db
      .prepare(
        `INSERT INTO lesson_progress
           (course_id, lesson_id, skipped, position, completed_at, completed_day, updated_at)
         VALUES (?, ?, 0, '{"step":"done"}', ?, ?, ?)`
      )
      .run(courseId, lessonId, at(offset), day(offset), at(offset))
    return this
  }

  /**
   * Starts `lessonId` and leaves it at `position` (§7.3), with its Recall
   * exercise queue when the ticks are done.
   */
  startLesson(
    courseId: string,
    lessonId: string,
    position: object,
    recallQueue: string[] | null = null
  ): this {
    this.db
      .prepare(
        `INSERT INTO lesson_progress
           (course_id, lesson_id, skipped, position, recall_ticked, recall_queue, updated_at)
         VALUES (?, ?, 0, ?, ?, ?, ?)`
      )
      .run(
        courseId,
        lessonId,
        JSON.stringify(position),
        recallQueue ? "[]" : null,
        recallQueue ? JSON.stringify(recallQueue) : null,
        Date.now()
      )
    return this
  }

  /** The learner picked `optionId` for a guess before Read (WF-E2). */
  guess(
    courseId: string,
    lessonId: string,
    guessId: string,
    optionId: string
  ): this {
    this.db
      .prepare(
        `INSERT INTO guess_answer (course_id, lesson_id, guess_id, option_id, answered_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(courseId, lessonId, guessId, optionId, Date.now())
    return this
  }

  /** Unsent text saved under `key` (§8.4 Typed text). */
  saveDraft(key: string, text: string, at = Date.now()): this {
    this.db
      .prepare("INSERT INTO draft (key, text, updated_at) VALUES (?, ?, ?)")
      .run(key, text, at)
    return this
  }

  /**
   * Every row a learner's progress lives in, for "writes nothing" (v1.3
   * tasks.md Tests): the session's active time is left out, as it grows
   * while a page is open.
   */
  learnerRows(): Record<string, unknown[]> {
    const all = (sql: string) => this.db.prepare(sql).all()
    return {
      attempt: all("SELECT * FROM attempt ORDER BY id"),
      concept_schedule: all(
        "SELECT * FROM concept_schedule ORDER BY course_id, concept_id"
      ),
      lesson_progress: all(
        "SELECT * FROM lesson_progress ORDER BY course_id, lesson_id"
      ),
      guess_answer: all(
        "SELECT * FROM guess_answer ORDER BY course_id, lesson_id, guess_id"
      ),
      answer_note: all("SELECT * FROM answer_note ORDER BY id"),
      draft: all("SELECT * FROM draft ORDER BY key"),
      shown_up_day: all("SELECT * FROM shown_up_day ORDER BY day"),
      session: (all("SELECT * FROM session ORDER BY id") as object[]).map(
        (r) => ({ ...r, active_ms: undefined })
      ),
    }
  }

  /** The lesson's progress row, or undefined when it has none. */
  lessonRow(
    courseId: string,
    lessonId: string
  ):
    | { skipped: number; position: string | null; completed_at: number | null }
    | undefined {
    return this.db
      .prepare(
        "SELECT skipped, position, completed_at FROM lesson_progress WHERE course_id = ? AND lesson_id = ?"
      )
      .get(courseId, lessonId) as
      | {
          skipped: number
          position: string | null
          completed_at: number | null
        }
      | undefined
  }

  /** An answer note, stuck after `lessonId` or added on the Answers tab. */
  note(
    courseId: string,
    keyQuestionId: string,
    text: string,
    lessonId: string | null = null
  ): this {
    // Strictly increasing, so notes seeded in one millisecond keep their
    // order (the Answers tab sorts by created_at, then a random id).
    const t = Math.max(Date.now(), this.lastNoteAt + 1)
    this.lastNoteAt = t
    this.db
      .prepare(
        `INSERT INTO answer_note
           (id, course_id, key_question_id, lesson_id, text, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(randomUUID(), courseId, keyQuestionId, lessonId, text, t, t)
    return this
  }

  /** The course's concepts with a review schedule, with their due days. */
  schedules(courseId: string): Record<string, string> {
    const rows = this.db
      .prepare(
        "SELECT concept_id, due_day FROM concept_schedule WHERE course_id = ?"
      )
      .all(courseId) as { concept_id: string; due_day: string }[]
    return Object.fromEntries(rows.map((r) => [r.concept_id, r.due_day]))
  }

  /** The course's answer notes' texts, oldest first. */
  notes(courseId: string): string[] {
    return this.db
      .prepare(
        "SELECT text FROM answer_note WHERE course_id = ? ORDER BY created_at, id"
      )
      .pluck()
      .all(courseId) as string[]
  }

  /**
   * A review schedule row for a concept, due on `day(dueOffset)`. `cursor`
   * picks the review version shown next (§7.4); `interval`, `reviews` and
   * `grade` give a reviewed concept's state (default: never reviewed).
   */
  schedule(
    courseId: string,
    conceptId: string,
    {
      due,
      last,
      cursor = 0,
      interval = 1,
      reviews = 0,
      grade = null,
    }: {
      due: number
      last: number
      cursor?: number
      interval?: number
      reviews?: number
      grade?: "forgot" | "partly" | "remembered" | null
    }
  ): this {
    this.db
      .prepare(
        `INSERT INTO concept_schedule
           (course_id, concept_id, lesson_day, due_day, interval_days, ease,
            last_event_day, later_day_reviews, last_grade, version_cursor)
         VALUES (?, ?, ?, ?, ?, 2.5, ?, ?, ?, ?)`
      )
      .run(
        courseId,
        conceptId,
        day(last),
        day(due),
        interval,
        day(last),
        reviews,
        grade,
        cursor
      )
    return this
  }

  /**
   * One answered attempt (a review or a first checkpoint answer), in session
   * `sessionId` when given.
   */
  attempt(
    context: "review" | "checkpoint" | "recall",
    courseId: string,
    opts: {
      offset: number
      conceptId?: string
      exerciseId?: string
      sessionId?: string
      /** Default: right. */
      correct?: boolean | null
      selfMark?: "full" | "partial" | "none"
      /** What the learner gave, as stored (`ItemAnswer`). */
      response?: unknown
      isRetry?: boolean
    }
  ): this {
    this.db
      .prepare(
        `INSERT INTO attempt
           (id, session_id, context, course_id, concept_id, exercise_id,
            correct, self_mark, response, is_retry, day, answered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        randomUUID(),
        opts.sessionId ?? "seed",
        context,
        courseId,
        opts.conceptId ?? null,
        opts.exerciseId ?? null,
        opts.correct === undefined
          ? 1
          : opts.correct === null
            ? null
            : +opts.correct,
        opts.selfMark ?? null,
        opts.response === undefined ? null : JSON.stringify(opts.response),
        opts.isRetry ? 1 : 0,
        day(opts.offset),
        at(opts.offset)
      )
    return this
  }

  /** How many sessions have been started. */
  sessionCount(): number {
    return this.db
      .prepare("SELECT count(*) FROM session")
      .pluck()
      .get() as number
  }

  /** The player's rows for one session: its position and answers (§8.4). */
  sessionRow(id: string): { position: string; ended_at: number | null } {
    return this.db
      .prepare("SELECT position, ended_at FROM session WHERE id = ?")
      .get(id) as { position: string; ended_at: number | null }
  }

  /**
   * A session at `position` in `courseId`, started a minute ago; ended when
   * the position is an end screen. Returns its id.
   */
  session(
    courseId: string,
    position: { unit: string; [key: string]: unknown },
    opts: {
      checkpointQueue?: string[]
      activeMs?: number
      kind?: "standard" | "full_lesson"
    } = {}
  ): string {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO session
           (id, kind, minutes, course_id, review_queue, checkpoint_queue,
            position, active_ms, started_at, ended_at)
         VALUES (?, ?, 15, ?, '[]', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        opts.kind ?? "standard",
        courseId,
        opts.checkpointQueue ? JSON.stringify(opts.checkpointQueue) : null,
        JSON.stringify(position),
        opts.activeMs ?? 0,
        now - 60_000,
        position.unit === "end" ? now - 1000 : null
      )
    return id
  }

  /** Sets a session's active time (§7.7), as if that much time had passed. */
  activeMs(sessionId: string, ms: number): this {
    this.db
      .prepare("UPDATE session SET active_ms = ? WHERE id = ?")
      .run(ms, sessionId)
    return this
  }

  /** A draft's text, or undefined when there is none (§6). */
  draft(key: string): string | undefined {
    return this.db
      .prepare("SELECT text FROM draft WHERE key = ?")
      .pluck()
      .get(key) as string | undefined
  }

  /** When the draft was saved, by the client's clock. */
  draftAt(key: string): number | undefined {
    return this.db
      .prepare("SELECT updated_at FROM draft WHERE key = ?")
      .pluck()
      .get(key) as number | undefined
  }

  /** The drafts whose keys start with `prefix`, by key. */
  drafts(prefix: string): Record<string, string> {
    const rows = this.db
      .prepare("SELECT key, text FROM draft WHERE key LIKE ? || '%'")
      .all(prefix) as { key: string; text: string }[]
    return Object.fromEntries(rows.map((r) => [r.key, r.text]))
  }

  /** One context's attempts, in answer order (§6). */
  attempts(context: "recall" | "review" | "checkpoint"): {
    exercise_id: string | null
    correct: number | null
    confidence: string | null
    self_mark: string | null
    grade: string
    is_retry: number
  }[] {
    return this.db
      .prepare(
        `SELECT exercise_id, correct, confidence, self_mark, grade, is_retry
           FROM attempt WHERE context = ? ORDER BY answered_at, rowid`
      )
      .all(context) as ReturnType<Seed["attempts"]>
  }

  /** The lesson's Recall exercise queue (§7.3). */
  recallQueue(courseId: string, lessonId: string): string[] | null {
    const raw = this.db
      .prepare(
        "SELECT recall_queue FROM lesson_progress WHERE course_id = ? AND lesson_id = ?"
      )
      .pluck()
      .get(courseId, lessonId) as string | null | undefined
    return raw ? (JSON.parse(raw) as string[]) : null
  }

  /** The `typed` text of each review or warm-up attempt, in answer order (v1.3 D2, D3). */
  typed(context: "review" | "warmup"): (string | null)[] {
    const rows = this.db
      .prepare(
        "SELECT response FROM attempt WHERE context = ? ORDER BY answered_at, rowid"
      )
      .pluck()
      .all(context) as string[]
    return rows.map((r) => (JSON.parse(r) as { typed?: string }).typed ?? null)
  }

  /** Review attempts' grades, in answer order. */
  reviewGrades(): string[] {
    return this.db
      .prepare(
        "SELECT grade FROM attempt WHERE context = 'review' ORDER BY answered_at, rowid"
      )
      .pluck()
      .all() as string[]
  }

  /** Every lesson completed and every checkpoint answered. */
  completeCourse(course: Course, offset: number): this {
    for (const l of course.lessons) this.completeLesson(course.id, l, offset)
    for (const x of course.checkpoints)
      this.attempt("checkpoint", course.id, { offset, exerciseId: x })
    return this
  }
}
