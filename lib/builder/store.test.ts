import { and, asc, eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import {
  build,
  buildActivity,
  buildStage,
  buildStep,
  courseRequest,
} from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { TransitionError } from "./machine"
import {
  applyEvent,
  createBuild,
  loadBuild,
  BuildNotRunning,
  ReplayMismatch,
  StepNeedsApproval,
  StepStore,
} from "./store"

// Durable replay and atomic state (tasks T004; spec FR-013, FR-018, FR-019).

let t: ReturnType<typeof createTestDb>
let db: Db
let clock = 100
const now = () => ++clock

beforeEach(() => {
  t = createTestDb()
  db = t.db
  db.insert(courseRequest)
    .values({ id: "r1", text: "Tides", createdAt: 1 })
    .run()
  createBuild(db, { id: "b1", requestId: "r1", origin: "app" }, now())
  applyEvent(db, "b1", { type: "start" }, now())
})
afterEach(() => t.close())

const activity = () =>
  db
    .select({ kind: buildActivity.kind, message: buildActivity.message })
    .from(buildActivity)
    .where(eq(buildActivity.buildId, "b1"))
    .orderBy(asc(buildActivity.id))
    .all()
const steps = () =>
  db
    .select()
    .from(buildStep)
    .where(eq(buildStep.buildId, "b1"))
    .orderBy(asc(buildStep.seq))
    .all()

/** The stage code for one attempt: a model step, then a tool step that uses it. */
async function attempt(
  store: StepStore,
  model: () => Promise<string>,
  tool: (s: string) => Promise<number>
) {
  store.beginAttempt()
  const a = await store.run(
    {
      kind: "model",
      name: "draft questions",
      state: { input: ["request"] },
      activity: "Drafted questions",
    },
    async () => ({
      result: await model(),
      state: { input: ["request", "reply"] },
    })
  )
  const b = await store.run(
    {
      kind: "tool",
      name: "workspace_write",
      activity: (n: number) => `Wrote ${n} bytes`,
    },
    async () => ({ result: await tool(a.result) })
  )
  return [a, b] as const
}

describe("builds", () => {
  it("creates a queued build with six waiting stages and applies events atomically", () => {
    db.insert(courseRequest)
      .values({ id: "r2", text: "Moons", createdAt: 1 })
      .run()
    createBuild(db, { id: "b2", requestId: "r2", origin: "operator" }, now())
    const b2 = loadBuild(db, "b2")
    expect(b2.state).toBe("queued")
    expect(Object.values(b2.stages).every((s) => s.status === "waiting")).toBe(
      true
    )
    expect(db.select().from(build).where(eq(build.id, "b2")).get()!.seq).toBe(2)

    const b1 = db.select().from(build).where(eq(build.id, "b1")).get()!
    expect(b1).toMatchObject({ state: "building", startedAt: 102 })
    const kq = db
      .select()
      .from(buildStage)
      .where(
        and(eq(buildStage.buildId, "b1"), eq(buildStage.stage, "key_questions"))
      )
      .get()
    expect(kq).toMatchObject({
      stage: "key_questions",
      status: "running",
      attempts: 1,
      startedAt: 102,
    })

    const before = activity().length
    expect(() => applyEvent(db, "b1", { type: "resume" }, now())).toThrow(
      TransitionError
    )
    expect(activity()).toHaveLength(before)
  })

  it("records stage results, the not-built reason and the finish time", () => {
    applyEvent(
      db,
      "b1",
      { type: "gate_passed", result: { questions: 3 } },
      now()
    )
    for (let i = 0; i < 3; i++)
      applyEvent(
        db,
        "b1",
        { type: "gate_failed", reason: "No lesson fits" },
        now()
      )
    const row = db.select().from(build).where(eq(build.id, "b1")).get()!
    expect(row).toMatchObject({
      state: "not_built",
      notBuiltReason: "No lesson fits",
    })
    expect(row.finishedAt).not.toBeNull()
    expect(loadBuild(db, "b1").stages.key_questions.result).toEqual({
      questions: 3,
    })
    expect(activity().map((a) => a.message)).toContain(
      "Scope failed: No lesson fits"
    )
  })
})

describe("step store", () => {
  it("commits each step with its activity and moves progress forward (FR-019)", async () => {
    const store = new StepStore(db, "b1", { now })
    const [a, b] = await attempt(
      store,
      async () => "Q1",
      async (s) => s.length
    )
    expect(a).toMatchObject({
      result: "Q1",
      replayed: false,
      state: { input: ["request", "reply"] },
    })
    expect(b.result).toBe(2)
    expect(steps().map((s) => [s.seq, s.status, s.tries])).toEqual([
      [1, "committed", 1],
      [2, "committed", 1],
    ])
    expect(
      activity()
        .filter((x) => x.kind === "step")
        .map((x) => x.message)
    ).toEqual(["Drafted questions", "Wrote 2 bytes"])
    expect(loadBuild(db, "b1").progress).toBeGreaterThan(0)
  })

  it("replays committed steps without running them after a restart (FR-013)", async () => {
    await attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q1",
      async () => 7
    )
    const model = vi.fn(async () => "other")
    const tool = vi.fn(async () => 0)
    const [a, b] = await attempt(new StepStore(db, "b1", { now }), model, tool)
    expect(model).not.toHaveBeenCalled()
    expect(tool).not.toHaveBeenCalled()
    expect([a.result, b.result, a.replayed]).toEqual(["Q1", 7, true])
  })

  it("repeats only the interrupted step, once automatically, and logs it", async () => {
    // Process 1 commits the model step and dies during the tool step.
    const crash = new Promise<number>(() => {})
    void attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q1",
      () => crash
    )
    await vi.waitFor(() => expect(steps()).toHaveLength(2))
    expect(steps()[1].status).toBe("running")

    // Process 2 repeats it.
    const model = vi.fn(async () => "x")
    const tool = vi.fn(async () => 5)
    void attempt(new StepStore(db, "b1", { now }), model, () => crash)
    await vi.waitFor(() => expect(steps()[1].tries).toBe(2))
    expect(model).not.toHaveBeenCalled()
    expect(activity().filter((x) => x.kind === "retry")).toEqual([
      {
        kind: "retry",
        message: "Repeating workspace_write after an interruption",
      },
    ])

    // Interrupted again: process 3 needs approval and runs nothing.
    await expect(
      attempt(new StepStore(db, "b1", { now }), model, tool)
    ).rejects.toThrow(StepNeedsApproval)
    expect(tool).not.toHaveBeenCalled()

    // After Continue it repeats once more and commits.
    const [, b] = await attempt(
      new StepStore(db, "b1", { now, approveRepeat: true }),
      model,
      tool
    )
    expect(b.result).toBe(5)
    expect(steps().map((s) => [s.status, s.tries])).toEqual([
      ["committed", 1],
      ["committed", 3],
    ])
  })

  it("asks before repeating a step that is not safe to repeat", async () => {
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    const def = {
      kind: "tool",
      name: "publish",
      repeatable: false,
      activity: "Published",
    } as const
    void store.run(def, () => new Promise(() => {}))
    await vi.waitFor(() => expect(steps()).toHaveLength(1))
    const next = new StepStore(db, "b1", { now })
    next.beginAttempt()
    await expect(next.run(def, async () => ({ result: 1 }))).rejects.toThrow(
      StepNeedsApproval
    )
  })

  it("retries a failed step in place without counting it as an interruption", async () => {
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    const def = { kind: "model", name: "draft", activity: "Drafted" } as const
    await expect(
      store.run(def, async () => {
        throw new Error("503")
      })
    ).rejects.toThrow("503")
    store.noteRetry("Retrying after a temporary ChatGPT failure")
    await store.run(def, async () => ({ result: "ok" }))
    expect(steps().map((s) => [s.seq, s.status, s.tries])).toEqual([
      [1, "committed", 1],
    ])
    expect(activity().map((a) => a.kind)).toEqual(
      expect.arrayContaining(["problem", "retry", "step"])
    )
  })

  it("refuses a replay that asks for a different step", async () => {
    await attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q1",
      async () => 1
    )
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    await expect(
      store.run(
        { kind: "tool", name: "web_fetch", activity: "" },
        async () => ({ result: 1 })
      )
    ).rejects.toThrow(ReplayMismatch)
  })

  it("starts a gate's next attempt after the last saved step", async () => {
    await attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q1",
      async () => 1
    )
    applyEvent(db, "b1", { type: "gate_failed", reason: "Vague" }, now())
    const tool = vi.fn(async () => 9)
    const [a] = await attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q2",
      tool
    )
    expect(a).toMatchObject({ result: "Q2", replayed: false })
    expect(steps().map((s) => [s.seq, s.attempt])).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 2],
    ])
  })

  it("keeps a step committed when the build was paused while it ran", async () => {
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    const progress = loadBuild(db, "b1").progress
    await store.run(
      { kind: "model", name: "draft", activity: "Drafted" },
      async () => {
        applyEvent(db, "b1", { type: "pause", reason: "access_lost" }, now())
        return { result: "late" }
      }
    )
    expect(steps()[0].status).toBe("committed")
    expect(loadBuild(db, "b1")).toMatchObject({ state: "paused", progress })
  })

  it("replaces an unfinished step when the code falls back to another", async () => {
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    await expect(
      store.run(
        { kind: "model", name: "hosted search", activity: "" },
        async () => {
          throw new Error("unsupported")
        }
      )
    ).rejects.toThrow()
    await store.run(
      { kind: "model", name: "propose sources", activity: "Proposed" },
      async () => ({
        result: ["a"],
      })
    )
    expect(steps().map((s) => [s.seq, s.name, s.status])).toEqual([
      [1, "propose sources", "committed"],
    ])
  })

  it("starts no new step unless the build is Building, but still replays (SC-003)", async () => {
    await attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q1",
      async () => 1
    )
    applyEvent(db, "b1", { type: "pause", reason: "usage_limit" }, now())
    const model = vi.fn(async () => "x")
    const [a] = await attempt(
      new StepStore(db, "b1", { now }),
      model,
      async () => 1
    )
    expect(a.result).toBe("Q1")
    const exec = vi.fn(async () => ({ result: "x" as unknown }))
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    await store.run(
      { kind: "model", name: "draft questions", activity: "" },
      exec
    )
    await store.run(
      { kind: "tool", name: "workspace_write", activity: "" },
      exec
    )
    await expect(
      store.run({ kind: "model", name: "more", activity: "" }, exec)
    ).rejects.toThrow(BuildNotRunning)
    expect(model).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
  })

  it("saves a step's usage once, and a replay does not count it again (T014)", async () => {
    const usage = { input_tokens: 10, output_tokens: 2, total_tokens: 12 }
    const def = { kind: "model" as const, name: "draft", activity: "Drafted" }
    const first = new StepStore(db, "b1", { now })
    first.beginAttempt()
    await first.run(def, async () => ({ result: 1, usage }))
    const [saved] = steps()
    expect(saved.usage).toEqual(usage)

    const again = new StepStore(db, "b1", { now })
    again.beginAttempt()
    const exec = vi.fn(async () => ({ result: 2, usage }))
    expect(await again.run(def, exec)).toMatchObject({ replayed: true })
    expect(exec).not.toHaveBeenCalled()
    expect(steps()).toEqual([saved])

    // A step without a response's usage, such as a tool's, keeps null.
    await again.run(
      { kind: "tool", name: "check", activity: "Checked" },
      async () => ({ result: 3 })
    )
    expect(steps()[1].usage).toBeNull()
  })

  it("returns the same values live as on replay", async () => {
    const def = { kind: "tool", name: "noop", activity: "Done" } as const
    const live = new StepStore(db, "b1", { now })
    live.beginAttempt()
    const first = await live.run(def, async () => ({
      result: { a: undefined, b: 1 } as unknown,
      state: undefined,
    }))
    const again = new StepStore(db, "b1", { now })
    again.beginAttempt()
    const replay = await again.run(def, async () => ({ result: 0 as unknown }))
    expect(first.result).toEqual({ b: 1 })
    expect(Object.keys(first.result as object)).toEqual(["b"])
    expect(replay.result).toEqual(first.result)
    expect(replay.state).toEqual(first.state)
  })
})

describe("a learner's pause request (v1.4 FR-005)", () => {
  const column = () =>
    db
      .select({ at: build.pauseRequestedAt, state: build.state })
      .from(build)
      .where(eq(build.id, "b1"))
      .get()!

  it("is stored on a Building build, and cleared when it pauses", () => {
    applyEvent(db, "b1", { type: "request_pause", at: 7 }, now())
    expect(column()).toEqual({ at: 7, state: "building" })
    expect(loadBuild(db, "b1").pauseRequestedAt).toBe(7)
    applyEvent(db, "b1", { type: "pause", reason: "learner" }, now())
    expect(column()).toEqual({ at: null, state: "paused" })
  })

  it("is refused for a Queued build and writes nothing", () => {
    db.insert(courseRequest)
      .values({ id: "r2", text: "Moons", createdAt: 1 })
      .run()
    createBuild(db, { id: "b2", requestId: "r2", origin: "app" }, now())
    const snapshot = () => ({
      builds: db.select().from(build).all(),
      activity: db.select().from(buildActivity).all(),
    })
    const before = snapshot()
    expect(() =>
      applyEvent(db, "b2", { type: "request_pause", at: 9 }, now())
    ).toThrow(TransitionError)
    expect(snapshot()).toEqual(before)
  })

  it("adds a line to the activity log once, however often it is asked", () => {
    applyEvent(db, "b1", { type: "request_pause", at: 7 }, now())
    applyEvent(db, "b1", { type: "request_pause", at: 8 }, now())
    expect(column().at).toBe(7)
    expect(
      activity().filter((a) => a.message === "Pause requested")
    ).toHaveLength(1)
  })

  it("pauses before new work as `learner`, while committed steps replay (D20)", async () => {
    await attempt(
      new StepStore(db, "b1", { now }),
      async () => "Q1",
      async () => 1
    )
    applyEvent(db, "b1", { type: "request_pause", at: 7 }, now())
    const exec = vi.fn(async () => ({ result: "x" as unknown }))
    const store = new StepStore(db, "b1", { now })
    store.beginAttempt()
    // Committed steps replay with the request pending, which stays.
    const replayed = await store.run(
      { kind: "model", name: "draft questions", activity: "" },
      exec
    )
    expect(replayed).toMatchObject({ result: "Q1", replayed: true })
    expect(column()).toEqual({ at: 7, state: "building" })
    await store.run(
      { kind: "tool", name: "workspace_write", activity: "" },
      exec
    )
    const before = steps()
    await expect(
      store.run({ kind: "model", name: "more", activity: "" }, exec)
    ).rejects.toThrow(BuildNotRunning)
    expect(exec).not.toHaveBeenCalled()
    expect(steps()).toEqual(before)
    expect(loadBuild(db, "b1")).toMatchObject({
      state: "paused",
      pauseReason: "learner",
      pauseRequestedAt: null,
    })
  })

  it("raises no shell notice when the learner pauses, and does for a usage limit", () => {
    const notices = () =>
      db.$client.prepare("SELECT pause_reason FROM build_notice").all()
    applyEvent(db, "b1", { type: "pause", reason: "learner" }, now())
    expect(notices()).toEqual([])
    applyEvent(db, "b1", { type: "continue" }, now())
    applyEvent(db, "b1", { type: "pause", reason: "usage_limit" }, now())
    expect(notices()).toEqual([{ pause_reason: "usage_limit" }])
  })
})

describe("the queue order of a build (v1.4 D19)", () => {
  const order = (id: string) =>
    db
      .select({ seq: build.seq, queueOrder: build.queueOrder })
      .from(build)
      .where(eq(build.id, id))
      .get()!

  const add = (id: string) => {
    db.insert(courseRequest)
      .values({ id: `r-${id}`, text: id, createdAt: 1 })
      .run()
    createBuild(db, { id, requestId: `r-${id}`, origin: "app" }, now())
  }

  it("starts as the creation order, and a build created later goes after one moved to the end", () => {
    expect(order("b1")).toEqual({ seq: 1, queueOrder: 1 })
    add("b2")
    expect(order("b2")).toEqual({ seq: 2, queueOrder: 2 })
    // What Continue does: after every other build (T005).
    db.update(build).set({ queueOrder: 3 }).where(eq(build.id, "b1")).run()
    add("b3")
    expect(order("b3")).toEqual({ seq: 3, queueOrder: 4 })
  })

  it("is never shared by two builds", () => {
    add("b2")
    expect(() =>
      db.update(build).set({ queueOrder: 1 }).where(eq(build.id, "b2")).run()
    ).toThrow(/UNIQUE/)
  })
})
