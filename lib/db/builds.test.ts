import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { BuildOrigin, BuildState } from "@/lib/builder/types"
import { createTestDb } from "@/test/db"

import type { Db } from "./client"
import {
  build,
  buildActivity,
  buildStage,
  buildStep,
  chatgptConnection,
  chatgptRegistration,
  courseRequest,
} from "./schema"

// v1.1 connection, ownership and checkpoint state (tasks T002; spec FR-008,
// FR-009, FR-014, FR-019, FR-022, SC-005).

let t: ReturnType<typeof createTestDb>
let db: Db
beforeEach(() => {
  t = createTestDb()
  db = t.db
  for (const id of ["r1", "r2"])
    db.insert(courseRequest)
      .values({ id, text: `Request ${id}`, createdAt: 1 })
      .run()
})
afterEach(() => t.close())

let seq = 0
function addBuild(
  requestId: string,
  state: BuildState = "queued",
  origin: BuildOrigin = "app",
  extra: Partial<typeof build.$inferInsert> = {}
): string {
  const id = `b${++seq}`
  db.insert(build)
    .values({
      id,
      seq,
      requestId,
      origin,
      state,
      createdAt: seq,
      updatedAt: seq,
      ...(state === "paused" ? { pauseReason: "usage_limit" as const } : {}),
      ...(state === "not_built" ? { notBuiltReason: "Gate failed" } : {}),
      ...(state === "done" ? { courseId: "tides-7f3k" } : {}),
      ...(["done", "not_built", "cancelled"].includes(state)
        ? { finishedAt: seq }
        : {}),
      ...extra,
    })
    .run()
  return id
}

const reserve = (id: string) =>
  db
    .update(courseRequest)
    .set({ operatorReservedAt: 5 })
    .where(eq(courseRequest.id, id))
    .run()

describe("ChatGPT connection", () => {
  it("seeds one Not connected row", () => {
    expect(db.select().from(chatgptConnection).all()).toEqual([
      {
        id: 1,
        hostId: null,
        activeRegistrationId: null,
        offerSeenAt: null,
        planUsageFirstEnabledAt: null,
        planNoticeDismissedAt: null,
        updatedAt: 0,
      },
    ])
    expect(() =>
      db.insert(chatgptConnection).values({ id: 2, updatedAt: 1 }).run()
    ).toThrow(/CHECK/)
  })

  const registration = (
    id: string,
    clientId: string,
    workspaceId = ""
  ): typeof chatgptRegistration.$inferInsert => ({
    id,
    clientId,
    subject: "user-1",
    workspaceId,
    createdAt: 1,
    updatedAt: 1,
  })

  it("keeps one registration per identity and workspace", () => {
    db.insert(chatgptRegistration).values(registration("g1", "oaiapp_1")).run()
    db.insert(chatgptRegistration)
      .values(registration("g2", "oaiapp_2", "ws-1"))
      .run()
    expect(() =>
      db
        .insert(chatgptRegistration)
        .values(registration("g3", "oaiapp_3"))
        .run()
    ).toThrow(/UNIQUE/)
    expect(() =>
      db
        .insert(chatgptRegistration)
        .values(registration("g4", "oaiapp_1", "ws-2"))
        .run()
    ).toThrow(/UNIQUE/)
  })

  it("defaults to plan usage off and rejects unknown states", () => {
    db.insert(chatgptRegistration).values(registration("g1", "oaiapp_1")).run()
    expect(db.select().from(chatgptRegistration).get()).toMatchObject({
      state: "ready",
      planUsage: false,
      usageLimitedAt: null,
    })
    expect(() =>
      db.$client
        .prepare("UPDATE chatgpt_registration SET state = 'connected'")
        .run()
    ).toThrow(/CHECK/)
  })

  it("forgets the active registration when it is deleted", () => {
    db.insert(chatgptRegistration).values(registration("g1", "oaiapp_1")).run()
    db.update(chatgptConnection).set({ activeRegistrationId: "g1" }).run()
    db.delete(chatgptRegistration).run()
    expect(
      db.select().from(chatgptConnection).get()?.activeRegistrationId
    ).toBe(null)
  })
})

describe("builds", () => {
  it("allows one active build per request", () => {
    addBuild("r1", "cancelled")
    addBuild("r1", "not_built")
    addBuild("r1", "paused")
    expect(() => addBuild("r1", "queued")).toThrow(/UNIQUE/)
    addBuild("r2", "queued")
  })

  it("runs one app build at a time", () => {
    addBuild("r1", "building")
    expect(() => addBuild("r2", "building")).toThrow(/UNIQUE/)
    addBuild("r2", "building", "operator")
  })

  it("orders the queue by a unique sequence", () => {
    addBuild("r1")
    expect(() =>
      db
        .insert(build)
        .values({
          id: "dup",
          seq,
          requestId: "r2",
          origin: "app",
          createdAt: 1,
          updatedAt: 1,
        })
        .run()
    ).toThrow(/UNIQUE/)
  })

  it("requires a reason when paused or Not built, and a course when Done", () => {
    expect(() =>
      addBuild("r1", "paused", "app", { pauseReason: null })
    ).toThrow(/CHECK/)
    expect(() =>
      addBuild("r1", "queued", "app", { pauseReason: "usage_limit" })
    ).toThrow(/CHECK/)
    expect(() =>
      addBuild("r1", "not_built", "app", { notBuiltReason: null })
    ).toThrow(/CHECK/)
    expect(() => addBuild("r1", "done", "app", { courseId: null })).toThrow(
      /CHECK/
    )
    expect(() =>
      db.$client
        .prepare(
          "INSERT INTO build (id, seq, request_id, origin, state, created_at, updated_at) VALUES ('x', 99, 'r1', 'app', 'running', 1, 1)"
        )
        .run()
    ).toThrow(/CHECK/)
  })

  it("has a finish time exactly when it has ended", () => {
    expect(() =>
      addBuild("r1", "cancelled", "app", { finishedAt: null })
    ).toThrow(/CHECK/)
    expect(() => addBuild("r1", "queued", "app", { finishedAt: 5 })).toThrow(
      /CHECK/
    )
  })

  it("never reopens an ended build", () => {
    for (const state of ["done", "not_built", "cancelled"] as const) {
      const id = addBuild("r1", state)
      expect(() =>
        db.$client
          .prepare(
            "UPDATE build SET state = 'queued', not_built_reason = NULL, course_id = NULL, finished_at = NULL WHERE id = ?"
          )
          .run(id)
      ).toThrow(/build_already_ended/)
    }
  })

  it("never moves displayed progress backward", () => {
    const id = addBuild("r1", "building")
    db.update(build).set({ progress: 400 }).where(eq(build.id, id)).run()
    expect(() =>
      db.update(build).set({ progress: 300 }).where(eq(build.id, id)).run()
    ).toThrow(/build_progress_decreased/)
    expect(() =>
      db.update(build).set({ progress: 1001 }).where(eq(build.id, id)).run()
    ).toThrow(/CHECK/)
  })
})

describe("request ownership (FR-022, SC-005)", () => {
  it("an operator reservation blocks an app build", () => {
    reserve("r1")
    expect(() => addBuild("r1")).toThrow(/request_reserved_by_operator/)
    addBuild("r1", "queued", "operator")
  })

  it("an active app build blocks the reservation", () => {
    addBuild("r1", "paused")
    expect(() => reserve("r1")).toThrow(/request_has_app_build/)
  })

  it("an ended app build does not block the reservation", () => {
    addBuild("r1", "cancelled")
    addBuild("r1", "not_built")
    reserve("r1")
  })

  it("whichever claim commits first wins, across connections", () => {
    // SQLite serializes writers, so concurrent claims commit in some order;
    // a second connection stands in for the other workflow.
    const Database = db.$client.constructor as typeof import("better-sqlite3")
    const other = new Database(t.path)
    const reserveOther = (id: string) =>
      other
        .prepare(
          "UPDATE course_request SET operator_reserved_at = 5 WHERE id = ?"
        )
        .run(id)
    try {
      addBuild("r1")
      expect(() => reserveOther("r1")).toThrow(/request_has_app_build/)
      reserveOther("r2")
      expect(() => addBuild("r2")).toThrow(/request_reserved_by_operator/)
    } finally {
      other.close()
    }
  })

  it("a reservation can be released and the app can then build", () => {
    reserve("r1")
    db.update(courseRequest).set({ operatorReservedAt: null }).run()
    addBuild("r1")
  })
})

describe("checkpoints", () => {
  it("keeps one row per stage with at most three gate attempts", () => {
    const id = addBuild("r1", "building")
    db.insert(buildStage)
      .values({ buildId: id, stage: "scope", attempts: 3, updatedAt: 1 })
      .run()
    expect(() =>
      db
        .insert(buildStage)
        .values({ buildId: id, stage: "scope", updatedAt: 1 })
        .run()
    ).toThrow(/UNIQUE|PRIMARY/)
    expect(() =>
      db
        .insert(buildStage)
        .values({ buildId: id, stage: "write", attempts: 4, updatedAt: 1 })
        .run()
    ).toThrow(/CHECK/)
  })

  it("commits a step's result with its time, and round-trips its state", () => {
    const id = addBuild("r1", "building")
    const state = { input: [{ role: "user", content: "Tides" }] }
    db.insert(buildStep)
      .values({
        buildId: id,
        seq: 1,
        stage: "key_questions",
        attempt: 1,
        kind: "model",
        name: "questions",
        state,
        startedAt: 1,
      })
      .run()
    expect(() =>
      db.update(buildStep).set({ status: "committed" }).run()
    ).toThrow(/CHECK/)
    db.update(buildStep)
      .set({ status: "committed", committedAt: 2, result: { ok: true } })
      .run()
    expect(db.select().from(buildStep).get()).toMatchObject({
      status: "committed",
      tries: 1,
      state,
      result: { ok: true },
    })
  })

  it("deletes a build's stages, steps and activity with it", () => {
    const id = addBuild("r1", "cancelled")
    db.insert(buildStage)
      .values({ buildId: id, stage: "scope", updatedAt: 1 })
      .run()
    db.insert(buildActivity)
      .values({ buildId: id, at: 1, kind: "status", message: "Cancelled" })
      .run()
    db.delete(build).where(eq(build.id, id)).run()
    expect(db.select().from(buildStage).all()).toEqual([])
    expect(db.select().from(buildActivity).all()).toEqual([])
  })
})
