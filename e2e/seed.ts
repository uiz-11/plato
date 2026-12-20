import Database from "better-sqlite3"

import { V2_TABLES } from "../lib/upgrade/courses"

// Seeds the e2e server's SQLite file directly, so a spec can start from a
// known state. The server reads the database on every request, so a seed shows
// on the next page load. v2 T011 took out the course seeds with the courses.

export class Seed {
  private db: Database.Database

  constructor(private readonly path = process.env.PLATO_E2E_DB_PATH!) {
    this.db = new Database(path, { fileMustExist: true })
    this.db.pragma("busy_timeout = 5000")
  }

  close() {
    this.db.close()
  }

  /** Clears every subject, lesson and what hangs on them. */
  reset(): this {
    this.db.pragma("foreign_keys = OFF")
    try {
      for (const t of V2_TABLES) this.db.exec(`DELETE FROM "${t}"`)
      // The two rows migration 0012 seeds, as at a first start.
      this.db.exec(
        "INSERT INTO tutor_memory (kind, text, tutor_lines, updated_at) VALUES ('learner', '', '[]', 0), ('notes', '', '[]', 0)"
      )
    } finally {
      this.db.pragma("foreign_keys = ON")
    }
    return this.chatgpt({ offerSeen: true })
  }

  /** A subject with no outline and no lesson. */
  subject(id: string, name: string): this {
    const at = Date.now()
    this.db
      .prepare(
        "INSERT INTO subject (id, name, left_out, created_at, last_worked_at) VALUES (?, ?, '', ?, ?)"
      )
      .run(id, name, at, at)
    return this
  }

  subjects(): number {
    return (
      this.db.prepare("SELECT count(*) AS n FROM subject").get() as {
        n: number
      }
    ).n
  }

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

  /**
   * Forgets every ChatGPT account. Specs other than the connection's keep the
   * first-visit offer answered, so it never covers their pages.
   */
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
}
