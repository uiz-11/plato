import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { eq } from "drizzle-orm"
import { loadBuild } from "@/lib/builder/store"
import { build } from "@/lib/db/schema"
import { createHarness, type Harness } from "@/test/runner"

import { applyStagedUpgrade, platoFolderOf } from "./upgrade"

// A staged upgrade is applied between builds (v1.6 T002, D12, FR-005).

let folder: string
let h: Harness
let exit: ReturnType<typeof vi.fn<(code: number) => void>>
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "plato-upgrade-"))
  mkdirSync(join(folder, "releases", "abc"), { recursive: true })
  exit = vi.fn()
  h = createHarness({ upgrade: { folder, exit } })
})
afterEach(() => {
  h.close()
  rmSync(folder, { recursive: true, force: true })
})

const stage = () =>
  symlinkSync(join(folder, "releases", "abc"), join(folder, "next"))
const staged = (name: string) => existsSync(join(folder, name))

it("finds the Plato folder two levels above the database", () => {
  expect(platoFolderOf("/x/Plato/data/plato.db")).toBe("/x/Plato")
})

it("does nothing when no upgrade is staged", async () => {
  const a = h.submit("leap-years")
  expect(applyStagedUpgrade(h.db, folder)).toBe(false)
  expect(await h.runner.tick()).toBe(true)
  expect(loadBuild(h.db, a.buildId).state).toBe("building")
  expect(exit).not.toHaveBeenCalled()
})

it("with no build Building, renames next to ready and exits, starting nothing", async () => {
  const a = h.submit("leap-years")
  stage()
  expect(await h.runner.tick()).toBe(false)
  expect(exit).toHaveBeenCalledExactlyOnceWith(0)
  expect(staged("next")).toBe(false)
  expect(staged("ready")).toBe(true)
  expect(h.calls).toEqual([])
  expect(loadBuild(h.db, a.buildId).state).toBe("queued")
  // The runner does not go on to start the build once it has asked to exit.
  expect(await h.runner.tick()).toBe(false)
  expect(h.calls).toEqual([])
})

it("waits for the build that is Building, then lands between it and the next", async () => {
  const a = h.submit("leap-years")
  const b = h.submit("how-encryption-works")
  expect(await h.runner.tick()).toBe(true) // a starts
  stage()
  await h.drain()
  expect(loadBuild(h.db, a.buildId).state).toBe("done")
  expect(loadBuild(h.db, b.buildId).state).toBe("queued")
  expect(h.calls.some((c) => c.buildId === b.buildId)).toBe(false)
  expect(exit).toHaveBeenCalledExactlyOnceWith(0)
  expect(staged("ready")).toBe(true)
})

it("is not held by a paused build", async () => {
  const a = h.submit("leap-years")
  expect(await h.runner.tick()).toBe(true)
  h.db
    .update(build)
    .set({ state: "paused", pauseReason: "learner" })
    .where(eq(build.id, a.buildId))
    .run()
  stage()
  expect(applyStagedUpgrade(h.db, folder)).toBe(true)
  expect(staged("ready")).toBe(true)
})
