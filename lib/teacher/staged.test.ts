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
import { applyStaged, type StagedDeps } from "./staged"
import { SIGNAL_GAP_MS } from "../tutor/limits"

// v2 T011, D133: the worker applies a staged upgrade at a look when no call,
// no job of the work after a lesson and no backup is running and no page has
// said in the last 40 s that the learner is there.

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
  vi.doUnmock("../tutor/ending")
  vi.resetModules()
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
    ["a call is running", () => (running = 1)],
    ["a backup is running", () => (backup = true)],
    [
      "the work after a lesson is running",
      () => lesson({ afterRunning: true }, AT - 3600_000),
    ],
    [
      "a preparing is running",
      () => lesson({ prepareRunning: true }, AT - 3600_000),
    ],
    [
      "a page said 20 s ago that the learner is there",
      () => lesson({}, AT - 20_000),
    ],
    [
      "a page said 40 s ago that the learner is there, to the ms",
      () => lesson({}, AT - SIGNAL_GAP_MS + 1),
    ],
  ])("holds it while %s, and leaves next where it is", (_name, setUp) => {
    stage()
    setUp()
    expect(applyStaged(deps())).toBe("hold")
    expect(linked("next")).toBe(true)
    expect(linked("ready")).toBe(false)
    expect(exit).not.toHaveBeenCalled()
  })

  it("applies it once the learner has been away 40 s, and a lesson idle for an hour does not hold it", () => {
    stage()
    lesson({}, AT - SIGNAL_GAP_MS)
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

describe("the worker's look", () => {
  it("applies a staged upgrade at every look, with no lesson and no subject in the database (D133)", async () => {
    const { tick } = await import("./worker")
    stage()
    expect(
      db.$client.prepare("SELECT count(*) FROM lesson").pluck().get()
    ).toBe(0)
    const call = {
      db,
      now: () => AT,
      connection: {} as never,
      prepare: false,
    }
    tick(call, { folder, backupRunning: () => false, exit })
    expect(exit).toHaveBeenCalledWith(0)
    expect(linked("ready")).toBe(true)
  })

  it("looks for a staged upgrade even when the rest of the look throws, and then throws", async () => {
    vi.resetModules()
    vi.doMock("../tutor/ending", () => ({
      decideAll: () => {
        throw new Error("one lesson's decision")
      },
    }))
    const { tick } = await import("./worker")
    stage()
    expect(() =>
      tick(
        { db, now: () => AT, connection: {} as never, prepare: false },
        { folder, backupRunning: () => false, exit }
      )
    ).toThrow("one lesson's decision")
    expect(exit).toHaveBeenCalledWith(0)
    expect(linked("ready")).toBe(true)
    vi.doUnmock("../tutor/ending")
    vi.resetModules()
  })

  it("does not look for a staged upgrade where none is given: a developer's shell", async () => {
    const { tick } = await import("./worker")
    stage()
    tick({ db, now: () => AT, connection: {} as never, prepare: false })
    expect(linked("next")).toBe(true)
  })
})
