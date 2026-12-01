import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { asc, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { applyEvent, loadBuild } from "@/lib/builder/store"
import { emptyDiagnostics, ProviderError } from "@/lib/chatgpt/errors"
import { clearContentCache, getCourse, listCourses } from "@/lib/content/load"
import { buildActivity, buildNotice, buildStep } from "@/lib/db/schema"
import { requestStatus } from "@/lib/engine/status"
import { readRequestBuilds, readRequests } from "@/lib/dal/load"
import { createHarness, type Harness } from "@/test/runner"

import { readBuiltManifest } from "./publication"
import { activeBuilds } from "./view"

// The app's build runner (tasks T007; spec FR-008, FR-011, FR-013, FR-020).

let h: Harness
beforeEach(() => {
  h = createHarness()
})
afterEach(() => h.close())

const state = (id: string) => loadBuild(h.db, id)

function activity(buildId: string) {
  return h.db
    .select({ kind: buildActivity.kind, message: buildActivity.message })
    .from(buildActivity)
    .where(eq(buildActivity.buildId, buildId))
    .orderBy(asc(buildActivity.id))
    .all()
}

function steps(buildId: string) {
  return h.db
    .select()
    .from(buildStep)
    .where(eq(buildStep.buildId, buildId))
    .orderBy(asc(buildStep.seq))
    .all()
}

function notices(buildId?: string) {
  return h.db
    .select({ kind: buildNotice.kind, reason: buildNotice.pauseReason })
    .from(buildNotice)
    .where(buildId ? eq(buildNotice.buildId, buildId) : undefined)
    .orderBy(asc(buildNotice.id))
    .all()
}

const providerError = (kind: ConstructorParameters<typeof ProviderError>[0]) =>
  new ProviderError(kind, emptyDiagnostics())

describe("the queue (FR-008, SC-002)", () => {
  it("runs two requests in order and publishes each as Ready with no deploy", async () => {
    const a = h.submit("leap-years")
    const b = h.submit("how-encryption-works")
    // While the first builds, the second waits behind it.
    const seen: string[] = []
    h.hook.fn = (_n, _task, buildId) => {
      seen.push(buildId)
      if (buildId === a.buildId) {
        expect(state(b.buildId).state).toBe("queued")
        const [first, second] = activeBuilds(h.db, h.clock.t)
        expect([first.id, first.state, first.queuePosition]).toEqual([
          a.buildId,
          "building",
          1,
        ])
        expect([second.id, second.state, second.queuePosition]).toEqual([
          b.buildId,
          "queued",
          2,
        ])
      }
    }
    await h.drain()

    // One at a time: every request of the first build came before the second's.
    expect(seen.indexOf(b.buildId)).toBe(seen.lastIndexOf(a.buildId) + 1)
    for (const { buildId, requestId } of [a, b]) {
      const snap = state(buildId)
      expect(snap.state).toBe("done")
      expect(snap.progress).toBe(1000)
      // The course is in the catalog, from the built root, with no deploy.
      const entry = readBuiltManifest(h.roots.built).find(
        (e) => e.requestId === requestId
      )!
      expect(entry.id).toBe(snap.courseId)
      vi.stubEnv("PLATO_CONTENT_DIR", h.roots.deployed)
      vi.stubEnv("PLATO_BUILT_DIR", h.roots.built)
      clearContentCache()
      expect(getCourse(entry.id)?.origin).toBe("built")
      // Its workspace is gone; the course does not depend on it.
      expect(existsSync(join(h.workspaces, buildId))).toBe(false)
    }
    // Both requests are Published (FR-009).
    const published = readBuiltManifest(h.roots.built)
    const builds = readRequestBuilds(h.db)
    for (const r of readRequests(h.db))
      expect(requestStatus(r, published, [], builds).status).toBe("published")
    expect(listCourses().filter((c) => c.origin === "built")).toHaveLength(2)
    // A Done notice for each, waiting for the shell (FR-014).
    expect(notices()).toEqual([
      { kind: "done", reason: null },
      { kind: "done", reason: null },
    ])
    vi.unstubAllEnvs()
  }, 60_000)

  it("pauses a queued build at the front when the connection is not usable, and resumes it on reconnect", async () => {
    h.conn.active = null
    const a = h.submit("leap-years")
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "access_lost",
    })
    expect(notices(a.buildId)).toEqual([
      { kind: "paused", reason: "access_lost" },
    ])
    // The original account is usable again: it resumes by itself (FR-011).
    h.conn.active = "r1"
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
  }, 60_000)

  it("keeps a usage-limited build paused at the front, blocking the next, until Continue", async () => {
    h.conn.blocked.set("r1", "usage_limit")
    const a = h.submit("leap-years")
    const b = h.submit("how-encryption-works")
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
    })
    expect(state(b.buildId).state).toBe("queued")
    // Reconnecting or the limit lifting does not resume it (FR-011).
    h.conn.blocked.delete("r1")
    expect(await h.runner.tick()).toBe(false)
    expect(state(a.buildId).state).toBe("paused")
    expect(h.calls).toEqual([])
  })

  it("pauses mid-build when ChatGPT reports a usage limit, with no further requests", async () => {
    const a = h.submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 3) throw providerError("usage_limit")
    }
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "usage_limit",
    })
    expect(h.calls).toHaveLength(3)
  })
})

describe("switching accounts (FR-004, FR-011, SC-003)", () => {
  it("pauses on a switch and waits for Continue, even if the original account returns", async () => {
    const a = h.submit("leap-years")
    h.hook.fn = (n) => {
      if (n === 2) {
        // The learner switches; the connection stops the request.
        h.conn.active = "r2"
        throw providerError("aborted")
      }
    }
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "different_account",
    })
    const sent = h.calls.length
    h.conn.active = "r1"
    await h.drain()
    expect(state(a.buildId).state).toBe("paused")
    expect(h.calls).toHaveLength(sent)
  })
})

describe("recovery (FR-013, SC-003)", () => {
  it("retries a brief outage in place and logs the retry", async () => {
    const a = h.submit("leap-years")
    let failures = 0
    h.hook.fn = (_n, task) => {
      if (task === "outline the course" && failures++ < 2)
        throw providerError("temporary")
    }
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
    const retries = activity(a.buildId).filter((x) => x.kind === "retry")
    expect(retries).toHaveLength(2)
    // A retry in the same process is not an interruption.
    expect(steps(a.buildId).every((s) => s.tries === 1)).toBe(true)
  }, 60_000)

  it("pauses after two minutes of temporary failures", async () => {
    const a = h.submit("leap-years")
    h.hook.fn = (n) => {
      if (n >= 2) throw providerError("temporary")
    }
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "interrupted",
    })
    expect(activity(a.buildId).map((x) => x.message)).toContain(
      "ChatGPT has been unavailable for more than 2 minutes"
    )
    // Completed work stays.
    expect(
      steps(a.buildId).filter((s) => s.status === "committed").length
    ).toBeGreaterThan(0)
  })

  it("after a restart, keeps completed steps and repeats only the interrupted one", async () => {
    const a = h.submit("leap-years")
    // The process dies during the fourth model request.
    h.hook.fn = async (n) => {
      if (n === 4) {
        const stopping = h.runner.stop()
        void stopping
        throw providerError("aborted")
      }
    }
    await h.runner.tick().then(() => h.runner.tick())
    const before = steps(a.buildId)
    const committed = before.filter((s) => s.status === "committed")
    const interrupted = before.filter((s) => s.status === "running")
    expect(state(a.buildId).state).toBe("building")
    expect(interrupted).toHaveLength(1)

    h.hook.fn = null
    const tasksBefore = h.calls.length
    const runner = h.restart()
    runner.recover()
    await h.drain(runner)
    expect(state(a.buildId).state).toBe("done")
    const after = steps(a.buildId)
    // Every committed step kept its result and ran once; the interrupted
    // step ran again, once, and the retry is in the log.
    for (const s of committed)
      expect(after.find((x) => x.seq === s.seq)).toMatchObject({
        status: "committed",
        tries: 1,
        committedAt: s.committedAt,
      })
    expect(after.find((x) => x.seq === interrupted[0].seq)?.tries).toBe(2)
    expect(
      activity(a.buildId)
        .filter((x) => x.kind === "retry")
        .map((x) => x.message)
    ).toEqual([`Repeating ${interrupted[0].name} after an interruption`])
    // No committed model request was sent again.
    const repeated = h.calls.slice(tasksBefore).map((c) => c.task)
    expect(repeated[0]).toBe(interrupted[0].name)
  }, 60_000)

  it("pauses for approval when the same step is interrupted twice", async () => {
    const a = h.submit("leap-years")
    let outlines = 0
    h.hook.fn = (_n, task) => {
      if (task === "outline the course" && ++outlines <= 2) {
        void h.runner.stop()
        throw providerError("aborted")
      }
    }
    await h.drain()
    h.restart()
    await h.drain() // repeats once by itself, and is interrupted again
    h.restart()
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "paused",
      pauseReason: "interrupted",
    })
    expect(outlines).toBe(2)
    // Continue approves one more repeat (FR-013).
    applyEvent(h.db, a.buildId, { type: "continue" }, h.clock.t)
    h.runner.approveRepeat(a.buildId)
    await h.drain()
    expect(state(a.buildId).state).toBe("done")
  }, 60_000)
})

describe("the end of a build", () => {
  it("records Not built with a notice and removes the workspace", async () => {
    const a = h.submit("leap-years", { decline: "Plato does not teach this" })
    await h.drain()
    expect(state(a.buildId)).toMatchObject({
      state: "not_built",
      notBuiltReason: "Plato does not teach this",
    })
    expect(notices(a.buildId)).toEqual([{ kind: "not_built", reason: null }])
    expect(existsSync(join(h.workspaces, a.buildId))).toBe(false)
  })

  it("cancels a running build, which never publishes and leaves nothing behind", async () => {
    const a = h.submit("leap-years")
    const b = h.submit("how-encryption-works")
    h.hook.fn = async (n, _task, buildId) => {
      if (buildId === a.buildId && n === 3) {
        expect(await h.runner.cancel(a.buildId)).toEqual({ cancelled: true })
        throw providerError("aborted")
      }
    }
    await h.drain()
    expect(state(a.buildId).state).toBe("cancelled")
    expect(state(b.buildId).state).toBe("done")
    expect(readBuiltManifest(h.roots.built).map((e) => e.requestId)).toEqual([
      b.requestId,
    ])
    expect(existsSync(join(h.workspaces, a.buildId))).toBe(false)
    expect(readdirSync(join(h.roots.built, "courses"))).toHaveLength(1)
    // Cancelling is not a build outcome the shell announces.
    expect(notices(a.buildId)).toEqual([])
    // The cancelled build's request is Not started again (FR-010).
    const r = readRequests(h.db).find((x) => x.id === a.requestId)!
    expect(requestStatus(r, [], [], readRequestBuilds(h.db)).status).toBe(
      "not_started"
    )
  }, 60_000)
})
