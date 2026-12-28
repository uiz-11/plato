import { spawnSync } from "node:child_process"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { openDb } from "../db/client"
import { backup, stageRestore } from "../db/files"
import { migrate, migrateOrExit } from "../db/migrate"
import { V2_TABLES } from "./courses"
import { removeBeforeV3, removeBeforeV3OrExit, type RemovalStop } from "./to-v3"

// v3 T009, the removal (D115 to D119), on made-up data in temporary folders.

const V16 = join(process.cwd(), "test/fixtures/v1.6")
// In every value planted before v3, and in none of a chat's.
const OLD = "old-482913"
const ACCOUNT = "0b7f7a52-3c1c-4b3e-9d53-0f2f6a1f0c11"
const ACCOUNT_2 = "1b7f7a52-3c1c-4b3e-9d53-0f2f6a1f0c12"

let dir: string
let data: string
let dbPath: string
let credentials: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-to-v3-"))
  data = join(dir, "data")
  dbPath = join(data, "plato.db")
  credentials = join(data, "credentials")
  mkdirSync(data)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const sql = (text: string, path = dbPath) => {
  const db = openDb(path)
  try {
    db.$client.exec(text)
  } finally {
    db.$client.close()
  }
}

/** Two old subjects, with a row in every table of v2, the two texts and the account. */
function seedOld(path = dbPath) {
  const db = openDb(path)
  migrate(db)
  db.$client.close()
  sql(
    `
    INSERT INTO subject (id, name, left_out, created_at, last_worked_at)
      VALUES ('o1', '${OLD} Rust', '${OLD}', 1, 2), ('o2', '${OLD} no lesson', '', 1, 2);
    INSERT INTO lesson (id, subject_id, number, title, agreed_at, ended_at, created_at)
      VALUES ('ol1', 'o1', 1, '${OLD}', 3, 4, 3), ('ol2', 'o1', 2, '${OLD}', 5, NULL, 5);
    INSERT INTO turn (id, lesson_id, seq, state, started_at) VALUES ('ot1', 'ol1', 1, 'done', 5);
    INSERT INTO entry (lesson_id, who, kind, body, turn_id, created_at)
      VALUES ('ol1', 'learner', 'text', '{"text":"${OLD}"}', NULL, 5),
             ('ol1', 'tutor', 'text', '{"text":"${OLD}"}', 'ot1', 6);
    INSERT INTO picture (entry_id, position, type, width, height, small, data)
      SELECT min(id), 0, 'image/png', 4, 3, CAST('${OLD} small' AS BLOB), CAST('${OLD} picture' AS BLOB)
        FROM entry WHERE lesson_id = 'ol1';
    INSERT INTO point (id, subject_id, position, text) VALUES ('op1', 'o1', 1, '${OLD}');
    INSERT INTO source (id, subject_id, url, title, text, fetched_at)
      VALUES ('os1', 'o1', 'https://example.com/${OLD}', '${OLD}', '${OLD}', 5);
    INSERT INTO lookup (turn_id, step, kind, query, started_at)
      VALUES ('ot1', 1, 'search', '${OLD}', 5);
    INSERT INTO review (id, lesson_id, first_entry_id, began_at, ended_at)
      VALUES ('or1', 'ol1', 1, 5, 6);
    INSERT INTO lesson_note (id, subject_id, review, subject_name, first_at, last_at, unanswered)
      VALUES ('on1', 'o1', 0, '${OLD}', 5, 6, 0);
    INSERT INTO tutor_memory (kind, text, tutor_lines, updated_at)
      VALUES ('learner', '${OLD}', '["${OLD}"]', 1), ('notes', '${OLD}', '[]', 1)
      ON CONFLICT (kind) DO UPDATE SET text = excluded.text, tutor_lines = excluded.tutor_lines;
    INSERT INTO chatgpt_registration (id, client_id, subject, email, name, created_at, updated_at)
      VALUES ('${ACCOUNT}', 'c1', 'u1', '${OLD}@example.com', '${OLD}', 1, 1);
    INSERT INTO chatgpt_connection (id, active_registration_id, updated_at)
      VALUES (1, '${ACCOUNT}', 1)
      ON CONFLICT (id) DO UPDATE SET active_registration_id = excluded.active_registration_id;
  `,
    path
  )
}

/** Chats: one in use, a new one with no message, one whose first message never started the program. */
function seedChats() {
  sql(`
    INSERT INTO subject (id, name, left_out, created_at, last_worked_at)
      VALUES ('c1', 'Go', '', 7, 8), ('c2', '', '', 7, 7), ('c3', '', '', 7, 9);
    INSERT INTO lesson (id, subject_id, number, session_id, created_at)
      VALUES ('cl1', 'c1', 1, 's1', 7), ('cl2', 'c2', 1, 's2', 7), ('cl3', 'c3', 1, 's3', 7);
    INSERT INTO turn (id, lesson_id, seq, state, failure, started_at)
      VALUES ('ct1', 'cl1', 1, 'done', NULL, 8), ('ct3', 'cl3', 1, 'failed', 'could_not_reply', 9);
    INSERT INTO entry (lesson_id, who, kind, body, turn_id, created_at)
      VALUES ('cl1', 'learner', 'text', '{"text":"hello"}', NULL, 8),
             ('cl1', 'tutor', 'text', '{"text":"hi"}', 'ct1', 8),
             ('cl3', 'learner', 'text', '{"text":"anyone?"}', NULL, 9);
    INSERT INTO picture (entry_id, position, type, width, height, small, data)
      SELECT min(id), 0, 'image/jpeg', 8, 6, CAST('a chat small' AS BLOB), CAST('a chat picture' AS BLOB)
        FROM entry WHERE lesson_id = 'cl1';
  `)
}

function seedSignIn() {
  mkdirSync(credentials)
  writeFileSync(join(credentials, `${ACCOUNT}.json`), `{"email":"${OLD}"}`)
  writeFileSync(join(credentials, `${ACCOUNT_2}.json`), `{"email":"${OLD}"}`)
  writeFileSync(join(credentials, `${ACCOUNT}.json.Ab_-9z.tmp`), OLD)
}

const rows = (table: string): unknown[] => {
  const db = new Database(dbPath, { readonly: true })
  try {
    return db.prepare(`SELECT * FROM "${table}"`).all()
  } finally {
    db.close()
  }
}
const names = (path = dbPath): string[] => {
  const db = new Database(path, { readonly: true })
  try {
    return db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY 1"
      )
      .pluck()
      .all() as string[]
  } finally {
    db.close()
  }
}
const everything = () => Object.fromEntries(names().map((t) => [t, rows(t)]))

/** The files under the data folder, but its backups, that hold `value`. */
function filesWith(value: string): string[] {
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]
    )
  return walk(data)
    .map((f) => relative(data, f))
    .filter((f) => !f.startsWith("backups/"))
    .filter((f) => readFileSync(join(data, f)).includes(value))
}

const remove = (stop?: (p: RemovalStop) => void) =>
  removeBeforeV3({ dbPath, credentialsDir: credentials, stop })
const signInLeft = () =>
  existsSync(credentials) ? readdirSync(credentials) : []

// The three chats seeded here and Reviews, which the migrations make.
describe("the removal", () => {
  beforeEach(() => {
    seedOld()
    seedChats()
    seedSignIn()
  })

  it("leaves nothing from before v3 in any table or file, and every chat as it was", () => {
    // The data holds what is to go: a row in every table of v2, and the value.
    for (const t of [...V2_TABLES, "chatgpt_registration"])
      expect(rows(t), t).not.toEqual([])
    expect(filesWith(OLD)).toContain("plato.db")
    expect(signInLeft()).toHaveLength(3)
    const before = everything()
    const ofChats = (t: string) =>
      (before[t] as Record<string, unknown>[]).filter(
        (r) => !JSON.stringify(r).includes(OLD)
      )

    expect(remove()).toEqual({ subjects: 2, signInFiles: 3 })

    expect(filesWith(OLD)).toEqual([])
    expect(existsSync(credentials)).toBe(false)
    expect(rows("subject")).toHaveLength(4)
    for (const t of ["subject", "lesson", "entry"])
      expect(rows(t), t).toEqual(ofChats(t))
    expect((rows("turn") as { id: string }[]).map((r) => r.id)).toEqual([
      "ct1",
      "ct3",
    ])
    // By id: the bytes are not words in JSON, so `ofChats` cannot tell them.
    const [, ofChat] = before.picture as { id: number; data: Buffer }[]
    expect(ofChat.data.toString()).toBe("a chat picture")
    expect(rows("picture")).toEqual([ofChat])
    for (const t of [
      "point",
      "source",
      "lookup",
      "tutor_memory",
      "review",
      "lesson_note",
    ])
      expect(rows(t), t).toEqual([])
    expect(rows("chatgpt_registration")).toEqual([])
    expect(rows("settings")).toEqual(before.settings)
  })

  it("changes nothing at a later start", () => {
    remove()
    const after = everything()
    expect(remove()).toEqual({ subjects: 0, signInFiles: 0 })
    expect(everything()).toEqual(after)
    expect(rows("subject")).toHaveLength(4)
  })

  it("keeps what is not Plato's in the sign-in folder, and the folder", () => {
    writeFileSync(join(credentials, "notes.json"), "mine")
    writeFileSync(join(credentials, `${ACCOUNT}.json.bak`), "mine")
    remove()
    expect(signInLeft().sort()).toEqual([`${ACCOUNT}.json.bak`, "notes.json"])
  })

  // The files are what matters: an empty folder must not keep Plato from starting.
  it("starts when the empty sign-in folder is a link and cannot be removed", () => {
    const real = join(dir, "elsewhere")
    renameSync(credentials, real)
    symlinkSync(real, credentials)
    expect(remove().signInFiles).toBe(3)
    expect(readdirSync(real)).toEqual([])
    expect(remove().signInFiles).toBe(0)
  })

  it("starts when the folder above the empty sign-in folder is read-only", () => {
    const above = join(dir, "above")
    mkdirSync(above)
    renameSync(credentials, join(above, "credentials"))
    credentials = join(above, "credentials")
    chmodSync(above, 0o500)
    try {
      expect(remove().signInFiles).toBe(3)
      expect(signInLeft()).toEqual([])
      expect(remove().signInFiles).toBe(0)
    } finally {
      chmodSync(above, 0o700)
    }
  })

  for (const [point, k] of [
    ["rows deleted", 1],
    ["rows gone", 1],
    ["tidied", 1],
    ["sign-in file gone", 1],
    ["removed", 1],
  ] as const)
    it(`killed with SIGKILL at "${point}", the next start finishes it`, () => {
      const before = everything()
      const r = spawnSync(
        "node",
        [
          "--conditions=react-server",
          "--import",
          "tsx",
          join(process.cwd(), "test/to-v3-kill-child.ts"),
          dbPath,
          credentials,
          point,
          String(k),
        ],
        { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } }
      )
      expect(r.signal, r.stderr).toBe("SIGKILL")
      if (point === "rows deleted") expect(everything()).toEqual(before)
      else expect(rows("subject")).toHaveLength(4)
      // The way back to v2.3 stays whole until the rows are gone and tidied.
      if (["rows deleted", "rows gone", "tidied"].includes(point))
        expect(signInLeft()).toHaveLength(3)
      if (point === "sign-in file gone") expect(signInLeft()).toHaveLength(2)

      remove()
      expect(filesWith(OLD)).toEqual([])
      expect(signInLeft()).toEqual([])
      expect(rows("subject")).toHaveLength(4)
      expect(rows("entry")).toHaveLength(3)
    }, 30_000)

  describe("when a step fails", () => {
    let said: string[]
    let exit: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      said = []
      for (const m of ["log", "error"] as const)
        vi.spyOn(console, m).mockImplementation((...a) => {
          said.push(a.map(String).join(" "))
        })
      exit = vi.spyOn(process, "exit").mockImplementation((() => {
        throw new Error("exited")
      }) as never)
    })
    const start = () =>
      removeBeforeV3OrExit({ dbPath, credentialsDir: credentials })

    it("in the rows: nothing is removed, Plato does not start, and no value is logged", () => {
      sql(`CREATE TRIGGER no BEFORE DELETE ON chatgpt_registration
             BEGIN SELECT RAISE(ABORT, '${OLD}'); END`)
      const before = everything()
      expect(start).toThrow("exited")
      expect(exit).toHaveBeenCalledWith(1)
      expect(everything()).toEqual(before)
      expect(signInLeft()).toHaveLength(3)
      expect(said).toEqual([
        "Removing what is from before v3 failed at start-up (SQLITE_CONSTRAINT_TRIGGER).",
      ])
    })

    it("in the sign-in files: Plato does not start, and the next start finishes", () => {
      const stuck = join(
        credentials,
        "2b7f7a52-3c1c-4b3e-9d53-0f2f6a1f0c13.json"
      )
      mkdirSync(stuck) // a folder is not removed as a file
      expect(start).toThrow("exited")
      expect(exit).toHaveBeenCalledWith(1)
      expect(rows("subject")).toHaveLength(4)
      rmSync(stuck, { recursive: true })
      exit.mockClear()
      start()
      expect(exit).not.toHaveBeenCalled()
      expect(signInLeft()).toEqual([])
    })

    it("in the tidying: Plato starts, says so, and the next start finishes", () => {
      // Another connection that reads keeps the log from being emptied.
      const reader = new Database(dbPath, { readonly: true })
      reader.exec("BEGIN")
      reader.prepare("SELECT count(*) FROM subject").get()
      start()
      expect(exit).not.toHaveBeenCalled()
      expect(said).toContain(
        "Plato could not tidy its database at start; it will try again."
      )
      expect(signInLeft()).toEqual([])
      expect(filesWith(OLD)).not.toEqual([])
      reader.exec("COMMIT")
      reader.close()
      start()
      expect(filesWith(OLD)).toEqual([])
    }, 30_000)
  })
})

it("does nothing without a sign-in folder or an old subject", () => {
  const db = openDb(dbPath)
  migrate(db)
  db.$client.close()
  seedChats()
  const before = everything()
  expect(remove()).toEqual({ subjects: 0, signInFiles: 0 })
  // The migrations make the two texts, empty; their rows go too.
  expect(everything()).toEqual({ ...before, tutor_memory: [] })
})

describe("a backup from before v3, restored into v3", () => {
  beforeEach(() => {
    vi.stubEnv("PLATO_DB_PATH", dbPath)
    vi.stubEnv("PLATO_TIME_ZONE", "UTC")
    vi.stubEnv("PLATO_BUILT_DIR", join(data, "built"))
    vi.spyOn(console, "log").mockImplementation(() => {})
    const db = openDb(dbPath)
    migrate(db)
    db.$client.close()
    seedChats()
  })

  it("of v2.3: nothing of it is left but in the backup", () => {
    const old = join(data, "backups/plato-old/plato.db")
    mkdirSync(join(data, "backups/plato-old"), { recursive: true })
    seedOld(old)
    stageRestore(old, dbPath)
    migrateOrExit()
    expect(filesWith(OLD)).toContain("plato.db") // it was restored
    expect(remove().subjects).toBe(2)
    expect(rows("subject")).toMatchObject([{ id: "reviews" }])
    expect(filesWith(OLD)).toEqual([])
    expect(readFileSync(old).includes(OLD)).toBe(true)
  })

  it("of v1.6: nothing of its courses is left but in the backups", () => {
    const v16 = join(dir, "v16")
    cpSync(V16, v16, {
      recursive: true,
      filter: (s) => !/MANIFEST|README|make/.test(s.slice(V16.length)),
    })
    // In the account and a course's words, and below in a course's files.
    const planted = new Database(join(v16, "plato.db"))
    planted
      .prepare("UPDATE chatgpt_registration SET email = ?, name = ?")
      .run(`${OLD}@example.com`, OLD)
    planted.prepare("UPDATE course_request SET text = ?").run(OLD)
    planted.close()
    const dest = join(data, "backups/plato-v16")
    backup(join(v16, "plato.db"), join(v16, "built"), dest)
    const course = readdirSync(join(dest, "built/courses"))[0]
    writeFileSync(join(dest, "built/courses", course, "planted.txt"), OLD)
    expect(readFileSync(join(dest, "plato.db")).includes(OLD)).toBe(true)

    stageRestore(dest, dbPath, undefined, new Date(), join(data, "built"))
    migrateOrExit()
    // v2's upgrade has taken the courses; the account is still there.
    expect(filesWith(OLD)).toContain("plato.db")
    remove()
    expect(rows("subject")).toMatchObject([{ id: "reviews" }])
    expect(rows("chatgpt_registration")).toEqual([])
    expect(filesWith(OLD)).toEqual([])
  })
})
