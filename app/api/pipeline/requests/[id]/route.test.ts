import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Db } from "@/lib/db/client"
import { build, courseRequest } from "@/lib/db/schema"
import { lockGate, setupDal } from "@/test/dal"

import { DELETE, POST } from "./route"

// One request for `course:build` (spec FR-021, FR-022): claim and release,
// behind the bearer gate.

const incoming = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => incoming.headers,
}))

const PASSCODE = "a-test-passcode-of-enough-length"
const OPEN = "11111111-1111-4111-8111-111111111111"
const BUILDING = "22222222-2222-4222-8222-222222222222"
const AT = Date.parse("2026-11-24T10:00:00Z")

let db: Db
let close: () => void
beforeEach(() => {
  ;({ db, close } = setupDal())
  db.insert(courseRequest)
    .values([
      { id: OPEN, text: "Open request", createdAt: AT },
      { id: BUILDING, text: "Being built", createdAt: AT + 1 },
    ])
    .run()
  db.insert(build)
    .values({
      id: "b1",
      seq: 1,
      requestId: BUILDING,
      origin: "app",
      state: "queued",
      createdAt: AT,
      updatedAt: AT,
    })
    .run()
})
afterEach(() => close())

function call(
  handler: typeof POST,
  id: string,
  headers: Record<string, string> = {}
) {
  incoming.headers = new Headers(headers)
  return handler(
    new Request(`http://plato.test/api/pipeline/requests/${id}`, {
      method: handler === POST ? "POST" : "DELETE",
      headers,
    }),
    { params: Promise.resolve({ id }) }
  )
}

const reserved = (id: string) =>
  db.select().from(courseRequest).where(eq(courseRequest.id, id)).get()
    ?.operatorReservedAt

describe("POST /api/pipeline/requests/[id]", () => {
  it("claims the request and returns it", async () => {
    const res = await call(POST, OPEN.toUpperCase())
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({
      id: OPEN,
      text: "Open request",
      createdAt: "2026-11-24T10:00:00.000Z",
    })
    expect(reserved(OPEN)).not.toBeNull()
  })

  it("refuses a request the app is building with 409", async () => {
    const res = await call(POST, BUILDING)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      error: "The app is building this request",
      reason: "app_build",
    })
    expect(reserved(BUILDING)).toBeNull()
  })

  it.each(["33333333-3333-4333-8333-333333333333", "not-a-uuid"])(
    "answers 404 for %s",
    async (id) => {
      expect((await call(POST, id)).status).toBe(404)
    }
  )
})

describe("DELETE /api/pipeline/requests/[id]", () => {
  it("releases the request to the app", async () => {
    await call(POST, OPEN)
    const res = await call(DELETE, OPEN)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ released: OPEN })
    expect(reserved(OPEN)).toBeNull()
  })
})

describe("with the gate on", () => {
  beforeEach(() => lockGate())

  it("accepts the passcode as a bearer token", async () => {
    const auth = { Authorization: `Bearer ${PASSCODE}` }
    expect((await call(POST, OPEN, auth)).status).toBe(200)
    expect((await call(DELETE, OPEN, auth)).status).toBe(200)
  })

  it.each([POST, DELETE])("refuses a request without it", async (handler) => {
    await call(POST, OPEN, { Authorization: `Bearer ${PASSCODE}` })
    const res = await call(handler, OPEN, { Cookie: "plato_session=x" })
    expect(res.status).toBe(401)
    expect(res.headers.get("www-authenticate")).toBe("Bearer")
    // Nothing changed.
    expect(reserved(OPEN)).not.toBeNull()
  })
})
