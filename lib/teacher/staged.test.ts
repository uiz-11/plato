import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import { createTestDb } from "@/test/db"

import { seedV2, type Seed } from "../tutor/seed"
import { applyStaged, HERE_MS, type StagedDeps } from "./staged"
import { tick } from "./worker"

// v2 D133, v3 D122: the worker applies a staged upgrade at a look when no answer
// and no backup is running and no page has said in the last 5 minutes that the
// learner is there.

const AT = Date.parse("2026-12-01T09:00:00Z")
let db: Db
let folder: string
let running: number
let backup: boolean
let exit: ReturnType<typeof vi.fn<(code: number) => void>>

beforeEach(() => {
  db = createTestDb().db
  folder = mkdtempSync(join(tmpdir(), "plato-staged-"))
  mkdirSync(join(folder, "releases", "next-one"), { recursive: true })
  running = 0
  backup = false
  exit = vi.fn<(code: number) => void>()
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

const stage = () =>
  symlinkSync(join(folder, "releases", "next-one"), join(folder, "next"))
const deps = (now = AT): StagedDeps => ({
  db,
  now: () => now,
  folder,
  running: () => running,
  backupRunning: () => backup,
  exit,
})
const linked = (name: string) => {
  try {
    lstatSync(join(folder, name))
    return true
  } catch {
    return false
  }
}

/** One started lesson, last signalled `agoMs` before AT, with the jobs given. */
function lesson(
  l: { afterRunning?: boolean; prepareRunning?: boolean },
  here = AT
) {
  const seed: Seed = {
    subjects: [
      {
        id: "s1",
        points: [{ id: "p1", text: "A point" }],
        lessons: [{ id: "l1", number: 1, started: true, ...l }],
      },
    ],
  } as Seed
  seedV2(db, seed, here)
}

describe("applyStaged", () => {
  it("does nothing when nothing is staged", () => {
    expect(applyStaged(deps())).toBe("none")
    expect(exit).not.toHaveBeenCalled()
  })

  it("applies it with no subject at all: renames next to ready and exits with 0", () => {
    stage()
    expect(applyStaged(deps())).toBe("exit")
    expect(linked("next")).toBe(false)
    expect(linked("ready")).toBe(true)
    expect(exit).toHaveBeenCalledWith(0)
  })

  it("applies it even when the link's target is gone", () => {
    symlinkSync(join(folder, "gone"), join(folder, "next"))
    expect(applyStaged(deps())).toBe("exit")
    expect(linked("ready")).toBe(true)
  })

  it.each([
    ["an answer is running", () => (running = 1)],
    ["a backup is running", () => (backup = true)],
    [
      "a page said 4:50 ago that the learner is there",
      () => lesson({}, AT - 290_000),
    ],
    [
      "a page said 5 minutes ago that the learner is there, to the ms",
      () => lesson({}, AT - HERE_MS + 1),
    ],
  ])("holds it while %s, and leaves next where it is", (_name, setUp) => {
    stage()
    setUp()
    expect(applyStaged(deps())).toBe("hold")
    expect(linked("next")).toBe(true)
    expect(linked("ready")).toBe(false)
    expect(exit).not.toHaveBeenCalled()
  })

  it.each([
    ["5 minutes ago, to the ms", {}, HERE_MS],
    ["5:10 ago", {}, 310_000],
    // Nothing takes these marks back, so they would hold it for good.
    [
      "an hour ago, with its note marked running",
      { afterRunning: true },
      3600_000,
    ],
    [
      "an hour ago, with its preparing marked running",
      { prepareRunning: true },
      3600_000,
    ],
  ])("applies it when the last signal was %s", (_name, marks, ago) => {
    stage()
    lesson(marks, AT - ago)
    expect(applyStaged(deps())).toBe("exit")
    expect(existsSync(join(folder, "ready"))).toBe(true)
  })

  it("holds, and says why, when the folder cannot be handed over (a ready that is still there)", () => {
    stage()
    mkdirSync(join(folder, "ready", "x"), { recursive: true })
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(applyStaged(deps())).toBe("hold")
    expect(exit).not.toHaveBeenCalled()
    expect(linked("next")).toBe(true)
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it("applies it at the next look after the hold ends", () => {
    stage()
    running = 1
    expect(applyStaged(deps())).toBe("hold")
    running = 0
    expect(applyStaged(deps(AT + 60_000))).toBe("exit")
  })
})

describe("the worker's look (v3 D121)", () => {
  const look = () => ({ folder, backupRunning: () => false, exit })

  it("applies a staged upgrade at every look, with no subject in the database (v2 D133)", () => {
    stage()
    expect(
      db.$client.prepare("SELECT count(*) FROM lesson").pluck().get()
    ).toBe(0)
    tick({ db, now: () => AT }, look())
    expect(exit).toHaveBeenCalledWith(0)
    expect(linked("ready")).toBe(true)
  })

  it("looks for a staged upgrade even when the repair throws, and then throws", () => {
    stage()
    db.$client.exec("ALTER TABLE turn RENAME TO turn_away")
    expect(() => tick({ db, now: () => AT }, look())).toThrow("turn")
    expect(exit).toHaveBeenCalledWith(0)
    expect(linked("ready")).toBe(true)
  })

  it("does not look for a staged upgrade where none is given: a developer's shell", () => {
    stage()
    tick({ db, now: () => AT })
    expect(linked("next")).toBe(true)
  })
})
