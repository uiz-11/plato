import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createTestDb } from "@/test/db"

import type { Db } from "./client"
import { chatgptConnection, chatgptRegistration } from "./schema"

// v1.1 connection state (tasks T002; spec FR-008, FR-009, FR-014, FR-019).

let t: ReturnType<typeof createTestDb>
let db: Db
beforeEach(() => {
  t = createTestDb()
  db = t.db
})
afterEach(() => t.close())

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
    subject = "user-1"
  ): typeof chatgptRegistration.$inferInsert => ({
    id,
    clientId,
    subject,
    createdAt: 1,
    updatedAt: 1,
  })

  it("keeps one registration per issued client", () => {
    db.insert(chatgptRegistration).values(registration("g1", "oaiapp_1")).run()
    // The same person in another workspace has another issued client.
    db.insert(chatgptRegistration).values(registration("g2", "oaiapp_2")).run()
    expect(() =>
      db
        .insert(chatgptRegistration)
        .values(registration("g3", "oaiapp_1", "user-2"))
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
