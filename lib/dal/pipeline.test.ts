import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import { build, courseRequest } from "@/lib/db/schema"
import { setNow, setupDal } from "@/test/dal"

import { listOpenRequests, reserveOpenRequests } from "./pipeline"
import { getTodayView } from "./today"

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

// Export reserves what it returns (spec FR-022, SC-005).

let db: Db
let close: () => void
let at: number
beforeEach(() => {
  ;({ db, close } = setupDal())
  at = setNow("2026-11-24T12:00:00Z")
  const request = (id: string, createdAt: number) =>
    db
      .insert(courseRequest)
      .values({ id, text: `Request ${id}`, createdAt })
      .run()
  request("r-open", 1)
  request("r-building", 2)
  request("r-later", 3)
  db.insert(build)
    .values({
      id: "b1",
      seq: 1,
      requestId: "r-building",
      origin: "app",
      state: "queued",
      createdAt: 2,
      updatedAt: 2,
    })
    .run()
})
afterEach(() => {
  vi.useRealTimers()
  close()
})

const reservedAt = (id: string) =>
  db.select().from(courseRequest).where(eq(courseRequest.id, id)).get()
    ?.operatorReservedAt

describe("listOpenRequests", () => {
  it("lists Not started requests without reserving them", async () => {
    expect((await listOpenRequests()).map((r) => r.id)).toEqual([
      "r-open",
      "r-later",
    ])
    expect(reservedAt("r-open")).toBeNull()
    expect(reservedAt("r-later")).toBeNull()
  })
})

describe("reserveOpenRequests", () => {
  it("returns Not started requests and reserves them", async () => {
    expect((await reserveOpenRequests()).map((r) => r.id)).toEqual([
      "r-open",
      "r-later",
    ])
    expect(reservedAt("r-open")).toBe(at)
    expect(reservedAt("r-later")).toBe(at)
    expect(reservedAt("r-building")).toBeNull()
  })

  it("returns the same requests again and keeps the first reservation", async () => {
    await reserveOpenRequests()
    setNow("2026-11-25T12:00:00Z")
    expect((await reserveOpenRequests()).map((r) => r.id)).toEqual([
      "r-open",
      "r-later",
    ])
    expect(reservedAt("r-open")).toBe(at)
  })

  it("then the app cannot build an exported request", async () => {
    await reserveOpenRequests()
    expect(() =>
      db
        .insert(build)
        .values({
          id: "b2",
          seq: 2,
          requestId: "r-open",
          origin: "app",
          createdAt: at,
          updatedAt: at,
        })
        .run()
    ).toThrow(/request_reserved_by_operator/)
  })

  it("shows the reservation on Today", async () => {
    await reserveOpenRequests()
    const view = await getTodayView()
    const rows = [...view.builds, ...view.requested]
    expect(rows.find((r) => r.id === "r-open")).toMatchObject({
      status: "not_started",
      reservedByOperator: true,
    })
    expect(rows.find((r) => r.id === "r-building")).toMatchObject({
      status: "building",
      build: "queued",
    })
  })
})
