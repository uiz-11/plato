import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { openDb } from "../db/client"
import { applyPendingRestore, stageRestore } from "../db/files"
import { takeLock } from "../db/lock"
import { migrate, migrationsFolder } from "../db/migrate"
import { bringAcross, bringBackupPath, Refused } from "./bring-across"
import { V2_TABLES } from "./courses"

// The one-time copy (v2 T013, decisions D162 to D167), on made-up databases in
// temporary folders only.

const NOW = new Date(Date.UTC(2026, 11, 21, 9, 0, 0))

let dir: string
let from: string
let to: string

function makeDb(path: string) {
  const db = openDb(path)
  try {
    migrate(db)
  } finally {
    db.$client.close()
  }
}

/** A made-up subject with a row in every V2_TABLES table. */
function seedSubject(path: string, id = "s1") {
  const db = new Database(path)
  try {
    db.exec(`
      INSERT INTO subject (id, name, lesson_minutes, left_out, created_at, last_worked_at)
        VALUES ('${id}', 'Tides', 30, '', 1, 2);
      INSERT INTO point (id, subject_id, position, text, taught_day, due_day, interval_days, ease)
        VALUES ('${id}-p1', '${id}', 1, 'Why there are two a day', '2026-12-19', '2026-12-22', 3, 2.5),
               ('${id}-p2', '${id}', 2, 'Spring and neap', NULL, NULL, NULL, NULL);
      INSERT INTO lesson (id, subject_id, number, title, agreed_at, started_at, ended_at, note_saved_at, note, created_at)
        VALUES ('${id}-l1', '${id}', 1, 'The moon pulls', 3, 4, 5, 6, '{"said":"x"}', 3),
               ('${id}-l2', '${id}', 2, NULL, NULL, NULL, NULL, NULL, NULL, 7);
      INSERT INTO turn (id, lesson_id, seq, state, output, started_at, ended_at)
        VALUES ('${id}-t1', '${id}-l1', 1, 'done', '[]', 4, 5);
      INSERT INTO entry (lesson_id, who, kind, body, turn_id, created_at)
        VALUES ('${id}-l1', 'tutor', 'text', '{"text":"Hello"}', '${id}-t1', 4),
               ('${id}-l1', 'learner', 'text', 'Hi', NULL, 5);
      INSERT INTO picture (entry_id, position, type, width, height, small, data)
        SELECT max(id), 0, 'image/png', 4, 3, x'0102', x'030405' FROM entry;
      INSERT INTO lookup (turn_id, step, kind, outcome, started_at, ended_at)
        VALUES ('${id}-t1', 1, 'write', 'ok', 4, 5);
      INSERT INTO review (id, lesson_id, first_entry_id, began_at, ended_at)
        VALUES ('${id}-r1', '${id}-l1', 1, 4, 5);
      INSERT INTO lesson_note (id, subject_id, review, first_at, last_at, unanswered)
        VALUES ('${id}-n1', '${id}', 0, 4, 5, 0);
      INSERT INTO source (id, subject_id, url, title, text, fetched_at)
        VALUES ('${id}-f1', '${id}', 'https://example.org/tides', 'Tides', 'Made-up text', 2);
      UPDATE tutor_memory SET text = 'Likes pictures', tutor_lines = '["Likes pictures"]', updated_at = 8 WHERE kind = 'learner';
      UPDATE tutor_memory SET text = 'Go slower', tutor_lines = '[]', updated_at = 9 WHERE kind = 'notes';
    `)
  } finally {
    db.close()
  }
}

/** Every table's rows, in order, plus the schema: what "unchanged" compares. */
function dump(path: string, only?: (t: string) => boolean) {
  const db = new Database(path, { readonly: true })
  try {
    const tables = (
      db
        .prepare("SELECT name, sql FROM sqlite_master ORDER BY type, name")
        .all() as { name: string; sql: string | null }[]
    ).filter((t) => (only ? only(t.name) : true))
    const out: Record<string, unknown> = {}
    for (const t of tables) {
      out[`schema:${t.name}`] = t.sql
      const isTable = db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
        )
        .get(t.name)
      if (isTable)
        out[t.name] = db.prepare(`SELECT * FROM "${t.name}" ORDER BY 1`).all()
    }
    return out
  } finally {
    db.close()
  }
}

// sqlite_sequence moves with the ids of entry, lookup and picture, and is checked on its own.
const notV2 = (t: string) => !V2_TABLES.includes(t) && t !== "sqlite_sequence"

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-t013-"))
  from = join(dir, "test-copy", "plato.db")
  to = join(dir, "learner", "plato.db")
  makeDb(from)
  makeDb(to)
  seedSubject(from)
  // The learner's own settings, which must stay hers.
  const db = new Database(to)
  db.exec("UPDATE settings SET hide_timer = 1, updated_at = 42 WHERE id = 1")
  db.close()
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = (o: Partial<Parameters<typeof bringAcross>[0]> = {}) =>
  bringAcross({ from, to, now: NOW, lockWaitMs: 50, ...o })

const backups = () =>
  existsSync(join(dir, "learner", "backups"))
    ? readdirSync(join(dir, "learner", "backups"))
    : []

describe("a full run", () => {
  it("copies every V2_TABLES table and leaves everything else of the learner's as it was", () => {
    const before = dump(to, notV2)
    const source = dump(from, (t) => V2_TABLES.includes(t))
    for (const t of V2_TABLES)
      expect((source[t] as unknown[]).length, t).toBeGreaterThan(0)

    const result = run()

    const after = dump(to)
    for (const t of V2_TABLES) {
      expect(after[t], t).toEqual(source[t])
      expect(result.rows[t], t).toBe((source[t] as unknown[]).length)
    }
    expect(dump(to, notV2)).toEqual(before)
    expect(after.sqlite_sequence).toHaveLength(3)
    expect(after.sqlite_sequence).toEqual(
      expect.arrayContaining([
        { name: "entry", seq: 2 },
        { name: "lookup", seq: 1 },
        { name: "picture", seq: 1 },
      ])
    )
    expect(result.backup).toBe(bringBackupPath(realpathSync(to), NOW))
    expect(existsSync(result.backup)).toBe(true)
  })

  it("keeps entry's AUTOINCREMENT counter past the copied ids", () => {
    run()
    const db = new Database(to)
    db.prepare(
      "INSERT INTO entry (lesson_id, who, kind, body, created_at) VALUES ('s1-l2', 'learner', 'text', 'next', 10)"
    ).run()
    const ids = (
      db.prepare("SELECT id FROM entry ORDER BY id").all() as {
        id: number
      }[]
    ).map((r) => r.id)
    db.close()
    expect(ids).toEqual([1, 2, 3])
  })

  it("relies on every V2_TABLES table having a primary key (the one-way EXCEPT, D165)", () => {
    const db = new Database(to, { readonly: true })
    for (const t of V2_TABLES) {
      const pk = (
        db.prepare(`PRAGMA table_info(${t})`).all() as { pk: number }[]
      ).filter((c) => c.pk > 0)
      expect(pk.length, t).toBeGreaterThan(0)
    }
    db.close()
  })

  it("only reads the test copy: its tables as before, and only a lock file added beside it", () => {
    const before = dump(from)
    const files = readdirSync(dirname(from)).sort()
    run()
    expect(dump(from)).toEqual(before)
    expect(readdirSync(dirname(from)).sort()).toEqual(
      [...files, "plato.lock"].sort()
    )
  })

  it("copies in any order of the tables, children before parents too", () => {
    const source = dump(from, (t) => V2_TABLES.includes(t))
    run({ order: [...V2_TABLES].reverse() })
    const after = dump(to)
    for (const t of V2_TABLES) expect(after[t], t).toEqual(source[t])
  })

  it("goes through when a table it does not copy already has a row with a missing parent", () => {
    const db = new Database(to)
    db.pragma("foreign_keys = OFF")
    db.exec(
      "INSERT INTO build_stage (build_id, stage, status, attempts, updated_at) VALUES ('gone', 'key_questions', 'passed', 1, 1)"
    )
    db.close()
    // The test copy's subject and its Reviews.
    expect(run().rows.subject).toBe(2)
  })
})

describe("refusals write nothing (D163)", () => {
  const refused = (expectMessage: RegExp) => {
    const before = dump(to)
    expect(() => run()).toThrow(Refused)
    expect(() => run()).toThrow(expectMessage)
    expect(dump(to)).toEqual(before)
    expect(backups()).toEqual([])
  }

  it("a subject with the same id already in the learner's", () => {
    seedSubject(to)
    // Only the subject: the gate that fires is the subject's own.
    const db = new Database(to)
    db.exec("DELETE FROM point; DELETE FROM lesson; DELETE FROM source")
    db.exec("UPDATE tutor_memory SET text = '', tutor_lines = '[]'")
    db.close()
    refused(/subject already has rows/)
  })

  for (const table of V2_TABLES.filter((t) => t !== "tutor_memory")) {
    it(`a row in the learner's ${table}, and nothing else`, () => {
      // Fill the target with a whole subject, then empty every other table,
      // so this table's row is the only thing a gate can see.
      seedSubject(to, "x")
      const db = new Database(to)
      db.pragma("foreign_keys = OFF")
      for (const t of V2_TABLES)
        if (t !== table && t !== "tutor_memory") db.exec(`DELETE FROM ${t}`)
      db.exec("UPDATE tutor_memory SET text = '', tutor_lines = '[]'")
      db.close()
      refused(new RegExp(`${table} already has rows`))
    })
  }

  for (const [kind, column, value] of [
    ["learner", "text", "x"],
    ["notes", "text", "x"],
    ["learner", "tutor_lines", '["x"]'],
    ["notes", "tutor_lines", '["x"]'],
  ] as const) {
    it(`the learner's ${kind} memory with ${column} set`, () => {
      const db = new Database(to)
      db.prepare(`UPDATE tutor_memory SET ${column} = ? WHERE kind = ?`).run(
        value,
        kind
      )
      db.close()
      refused(new RegExp(`memory is not empty: ${kind}`))
    })
  }

  it("migrations that differ", () => {
    const db = new Database(to)
    const n = db
      .prepare(
        "DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)"
      )
      .run().changes
    db.close()
    expect(n).toBe(1)
    refused(/not at the same release/)
  })

  it("a V2_TABLES table defined differently, with the same migrations", () => {
    const db = new Database(to)
    db.exec("ALTER TABLE source ADD COLUMN extra text")
    db.close()
    refused(/define source differently/)
  })

  for (const [side, kind] of [
    ["learner's", "notes"],
    ["test copy's", "learner"],
  ] as const) {
    it(`the ${side} tutor_memory without its ${kind} row`, () => {
      const db = new Database(side === "learner's" ? to : from)
      db.prepare("DELETE FROM tutor_memory WHERE kind = ?").run(kind)
      db.close()
      refused(
        new RegExp(
          `${side.replace("'", "'")} tutor_memory does not have its two rows`,
          "i"
        )
      )
    })
  }

  it("the same file by another path (a link to its folder)", () => {
    symlinkSync(join(dir, "learner"), join(dir, "link"))
    const before = dump(to)
    expect(() => run({ from: join(dir, "link", "plato.db") })).toThrow(
      /same file/
    )
    expect(dump(to)).toEqual(before)
  })

  it("a backup that cannot be written stops before any write", () => {
    // A file where the backups folder would be.
    writeFileSync(join(dir, "learner", "backups"), "")
    const before = dump(to)
    expect(() => run()).toThrow()
    expect(dump(to)).toEqual(before)
  })

  it("a test copy with no subject (the two paths swapped onto an empty one)", () => {
    const db = new Database(from)
    db.pragma("foreign_keys = ON")
    // Reviews is nobody's subject.
    db.exec("DELETE FROM subject WHERE id <> 'reviews'")
    db.close()
    refused(/test copy has no subject/)
  })

  for (const which of ["learner's", "test copy's"] as const) {
    it(`the ${which} Plato running (its lock held)`, () => {
      const lock = takeLock(which === "learner's" ? to : from)
      try {
        refused(/Plato is running/)
      } finally {
        lock.close()
      }
    })
  }

  it("the learner's Plato running on a link to its database file (its lock beside the link)", () => {
    mkdirSync(join(dir, "via-link"))
    const link = join(dir, "via-link", "plato.db")
    symlinkSync(to, link)
    const lock = takeLock(link)
    try {
      const before = dump(to)
      expect(() => run({ to: link })).toThrow(/Plato is running/)
      expect(dump(to)).toEqual(before)
      expect(backups()).toEqual([])
    } finally {
      lock.close()
    }
  })

  it("the learner's Plato running on its real file, the script given a link to it", () => {
    mkdirSync(join(dir, "via-link"))
    const link = join(dir, "via-link", "plato.db")
    symlinkSync(to, link)
    const lock = takeLock(to)
    try {
      const before = dump(to)
      expect(() => run({ to: link })).toThrow(/Plato is running/)
      expect(dump(to)).toEqual(before)
      expect(backups()).toEqual([])
    } finally {
      lock.close()
    }
  })

  it("the same file twice", () => {
    expect(() => run({ from: to })).toThrow(/same file/)
  })
})

describe("each check before COMMIT fails on its own and rolls back (D165)", () => {
  const failsWith = (
    message: string,
    o: Partial<Parameters<typeof bringAcross>[0]>
  ) => {
    const before = dump(to)
    expect(() => run(o)).toThrow(message)
    expect(dump(to)).toEqual(before)
  }

  it("a row missing: the row count", () => {
    failsWith("point has a different row count", {
      afterCopy: (db) => db.exec("DELETE FROM main.point WHERE id = 's1-p2'"),
    })
  })

  it("a value changed: the contents", () => {
    failsWith("lesson differs from the test copy", {
      afterCopy: (db) =>
        db.exec("UPDATE main.lesson SET title = 'changed' WHERE id = 's1-l1'"),
    })
  })

  it("a memory value changed: the contents of tutor_memory", () => {
    failsWith("tutor_memory differs from the test copy", {
      afterCopy: (db) =>
        db.exec(
          "UPDATE main.tutor_memory SET updated_at = 0 WHERE kind = 'notes'"
        ),
    })
  })

  it("an entry whose lesson is gone: foreign_key_check", () => {
    // The same number of rows on both sides, so only the key check sees it.
    failsWith("Check failed: foreign_key_check", {
      afterCopy: (db) => {
        // A picture goes with its entry, and would be counted first.
        db.exec("DELETE FROM src.picture; DELETE FROM main.picture")
        db.exec("DELETE FROM src.entry WHERE id = 2")
        db.exec("UPDATE main.entry SET lesson_id = 'gone' WHERE id = 2")
        db.exec("DELETE FROM main.entry WHERE id = 1")
        db.exec("INSERT INTO src.entry SELECT * FROM main.entry WHERE id = 2")
        db.exec("DELETE FROM src.entry WHERE id = 1")
      },
    })
  })

  it("integrity_check not ok", () => {
    failsWith("Check failed: integrity_check", {
      integrity: () => "row 1 missing from index point_position",
    })
  })
})

describe("a failure or a kill midway leaves the learner's as it was (D165)", () => {
  it("a throw after copying each table rolls back", () => {
    for (const [i, table] of V2_TABLES.entries()) {
      const before = dump(to)
      expect(() =>
        run({
          now: new Date(NOW.getTime() + i * 1000),
          stop: (p, t) => {
            if (p === "copied" && t === table) throw new Error(`fail at ${t}`)
          },
        })
      ).toThrow(`fail at ${table}`)
      expect(dump(to)).toEqual(before)
    }
  })

  it("a throw after every check, just before COMMIT, rolls back", () => {
    const before = dump(to)
    expect(() =>
      run({
        stop: (p) => {
          if (p === "checked") throw new Error("fail before commit")
        },
      })
    ).toThrow("fail before commit")
    expect(dump(to)).toEqual(before)
  })

  for (const [point, table] of [
    ["copied", "entry"],
    ["checked", undefined],
  ] as const) {
    it(`SIGKILL at ${point}${table ? ` ${table}` : ""}, holding the transaction open`, () => {
      const before = dump(to)
      const child = join(process.cwd(), "lib/upgrade/bring-child.ts")
      const r = spawnSync(
        "node",
        ["--import", "tsx", child, from, to, point, ...(table ? [table] : [])],
        { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } }
      )
      expect(r.signal, r.stderr).toBe("SIGKILL")
      expect(dump(to)).toEqual(before)
      const db = new Database(to, { readonly: true })
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok")
      db.close()
      // The kill dropped the locks: the next run goes through.
      expect(run().rows.subject).toBe(2)
    })
  }
})

describe("the backup (D164)", () => {
  it("restores the learner's database as it was before the copy", () => {
    const before = dump(to)
    const { backup } = run()
    expect(dump(to)).not.toEqual(before)
    stageRestore(backup, to, migrationsFolder, NOW)
    const result = applyPendingRestore(to, { migrationsFolder, now: NOW })
    expect(result?.status).toBe("restored")
    expect(dump(to)).toEqual(before)
  })
})

describe("the script (D167)", () => {
  const script = (a: string, b: string) =>
    spawnSync("node", [join(process.cwd(), "scripts/bring-across.ts"), a, b], {
      encoding: "utf8",
      env: { ...process.env, NODE_OPTIONS: "" },
    })
  const content = [
    "Tides",
    "Hello",
    "Likes pictures",
    "Go slower",
    "example.org",
  ]

  it("runs under plain node, prints table names and counts, and no row content", () => {
    const r = script(from, to)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain("entry: 2 rows")
    expect(r.stdout).toContain("before-bring-across-")
    for (const c of content) expect(r.stdout + r.stderr).not.toContain(c)
  })

  it("exits 1 on a refusal, naming the gate and nothing of the rows", () => {
    seedSubject(to)
    const r = script(from, to)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("Refused, nothing written")
    for (const c of content) expect(r.stdout + r.stderr).not.toContain(c)
  })
})
