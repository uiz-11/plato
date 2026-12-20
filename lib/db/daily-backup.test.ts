import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { backupNameAt } from "./files"
import { copyNameAt } from "@/lib/upgrade/courses"

import { checkMs, DailyBackup, type BackupRun } from "./daily-backup"

// The service's daily backup (v1.6 T003, FR-008, D24 to D30), with a fake
// clock and a fake child; the real child runs in e2e/daily-backup.spec.ts.

let dir: string
let t: number
let runs: string[]
let result: BackupRun
let ended: number
let hold: Promise<void> | null
let real: number
const DAY = 24 * 60 * 60 * 1000
const at = (iso: string) => Date.parse(iso)
const names = () => readdirSync(join(dir, "backups")).sort()

function make(zone = "UTC") {
  return new DailyBackup({
    dbPath: join(dir, "plato.db"),
    now: () => t,
    zone: () => zone,
    realNow: () => real,
    log: { error: vi.fn(), info: vi.fn() },
    onEnd: () => void ended++,
    run: async (dest) => {
      runs.push(dest)
      await hold
      if (result.ok) {
        mkdirSync(dest, { recursive: true })
        writeFileSync(join(dest, "plato.db"), "x")
      }
      return result
    },
  })
}

/** A finished backup of the learning day that holds `iso`. */
function backupAt(iso: string) {
  mkdirSync(join(dir, "backups", backupNameAt(at(iso))), { recursive: true })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-daily-"))
  mkdirSync(join(dir, "backups"))
  t = at("2026-12-01T09:00:00Z")
  real = Date.now()
  runs = []
  result = { ok: true, output: "" }
  ended = 0
  hold = null
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("once a learning day", () => {
  it("makes exactly 3 backups over 3 days, however often it looks", async () => {
    const b = make()
    for (const iso of [
      "2026-12-01T09:00:00Z",
      "2026-12-01T09:10:00Z",
      "2026-12-02T03:59:00Z", // still day 1
      "2026-12-02T04:11:00Z", // day 2
      "2026-12-02T20:00:00Z",
      "2026-12-03T04:00:00Z", // day 3
      "2026-12-03T23:00:00Z",
    ]) {
      t = at(iso)
      await b.check()
    }
    expect(runs).toHaveLength(3)
    expect(names()).toHaveLength(3)
    expect(ended).toBe(3)
  })

  it("turns the day at 04:00 in the learner's time zone", async () => {
    // 2026-12-01 in Berlin (UTC+1): 03:50 local is 02:50 UTC.
    const b = make("Europe/Berlin")
    t = at("2026-11-30T22:00:00Z") // 23:00 local on day 11-30
    await b.check()
    expect(runs).toHaveLength(1)
    t = at("2026-12-01T02:59:00Z") // 03:59 local: still day 11-30
    await b.check()
    expect(runs).toHaveLength(1)
    t = at("2026-12-01T03:11:00Z") // 04:11 local: day 12-01
    await b.check()
    expect(runs).toHaveLength(2)
  })

  it("makes none on a restart on a day that has a backup", async () => {
    backupAt("2026-12-01T02:00:00Z") // 02:00 UTC is still Nov 30's day
    t = at("2026-12-01T05:00:00Z")
    backupAt("2026-12-01T04:30:00Z")
    await make().check()
    expect(runs).toEqual([])
  })

  it("does not take a half-written folder for the day's backup", async () => {
    mkdirSync(join(dir, "backups", `${backupNameAt(t)}.tmp`))
    await make().check()
    expect(runs).toHaveLength(1)
  })

  it("never runs two at once", async () => {
    let release!: () => void
    hold = new Promise((r) => (release = r))
    const b = make()
    const first = b.check()
    expect(b.running).toBe(true)
    // Even when the day has turned while it runs.
    t += DAY
    await b.check()
    expect(runs).toHaveLength(1)
    release()
    await first
    expect(b.running).toBe(false)
  })
})

describe("30 days", () => {
  it("keeps one 30 learning days old and removes one 31 days old, and other names stay", async () => {
    backupAt("2026-11-01T09:00:00Z") // 30 days before Dec 1
    backupAt("2026-10-31T09:00:00Z") // 31 days
    mkdirSync(join(dir, "backups", "notes"))
    mkdirSync(join(dir, "backups", "plato-manual"))
    await make().check()
    expect(names()).toEqual(
      [
        backupNameAt(at("2026-11-01T09:00:00Z")),
        backupNameAt(t),
        "notes",
        "plato-manual",
      ].sort()
    )
  })

  it("removes a before-v2 copy of 31 learning days and keeps one of 30, only after a backup that worked (T011 D132)", async () => {
    const copy = (iso: string) => {
      mkdirSync(join(dir, "backups", copyNameAt(at(iso))), { recursive: true })
      return copyNameAt(at(iso))
    }
    const kept = copy("2026-11-01T09:00:00Z") // 30 days before Dec 1
    const old = copy("2026-10-31T09:00:00Z") // 31 days
    result = { ok: false, output: "no" }
    await make().check()
    expect(names()).toContain(old) // a failed backup removes nothing
    result = { ok: true, output: "" }
    await make().check()
    expect(names()).toContain(kept)
    expect(names()).not.toContain(old)
  })

  it("counts days by the learning day: 03:00 on the 31st day is still the 30th", async () => {
    backupAt("2026-11-02T03:00:00Z") // learning day Nov 1
    await make().check()
    expect(names()).toContain(backupNameAt(at("2026-11-02T03:00:00Z")))
  })
})

describe("a failed backup", () => {
  it("leaves the earlier ones, is not tried again that day, and is made the next day", async () => {
    backupAt("2026-10-31T09:00:00Z") // 31 days old: only a success removes it
    backupAt("2026-11-20T09:00:00Z")
    result = { ok: false, output: "no space left" }
    const b = make()
    await b.check()
    t += 3 * 60 * 60 * 1000
    await b.check()
    expect(runs).toHaveLength(1)
    expect(names()).toHaveLength(2)
    result = { ok: true, output: "" }
    t = at("2026-12-02T09:00:00Z")
    await b.check()
    expect(runs).toHaveLength(2)
    expect(names()).toContain(backupNameAt(t))
    expect(names()).not.toContain(backupNameAt(at("2026-10-31T09:00:00Z")))
  })

  it("is tried again by a server that has just started", async () => {
    result = { ok: false, output: "x" }
    await make().check()
    result = { ok: true, output: "" }
    await make().check()
    expect(runs).toHaveLength(2)
  })
})

describe("left-over .tmp folders (D26)", () => {
  const tmp = (iso: string) =>
    join(dir, "backups", `${backupNameAt(at(iso))}.tmp`)

  it("removes one nothing has touched for an hour, by the real clock, and keeps a fresh one", async () => {
    const old = tmp("2026-11-20T09:00:00Z")
    const fresh = tmp("2026-11-21T09:00:00Z")
    mkdirSync(old)
    mkdirSync(fresh)
    const hourAgo = new Date(real - 2 * 60 * 60 * 1000)
    utimesSync(old, hourAgo, hourAgo)
    // The fake clock is far ahead of the real one: it must not matter.
    await make().check()
    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
  })

  it("leaves other folders alone", async () => {
    mkdirSync(join(dir, "backups", "x.tmp"))
    const odd = join(dir, "backups", "x.tmp")
    const long = new Date(real - 5 * 60 * 60 * 1000)
    utimesSync(odd, long, long)
    await make().check()
    expect(existsSync(odd)).toBe(true)
  })
})

describe("PLATO_BACKUP_CHECK_MS (D24)", () => {
  it("is 10 minutes, and read only with test hooks", () => {
    expect(checkMs({})).toBe(600_000)
    expect(
      checkMs({ PLATO_TEST_HOOKS: "1", PLATO_BACKUP_CHECK_MS: "1000" })
    ).toBe(1000)
    expect(() => checkMs({ PLATO_BACKUP_CHECK_MS: "1000" })).toThrow(
      /TEST_HOOKS/
    )
    expect(() =>
      checkMs({ PLATO_TEST_HOOKS: "1", PLATO_BACKUP_CHECK_MS: "5" })
    ).toThrow(/at least 100/)
  })
})
