import { randomUUID } from "node:crypto"

import { isNull } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { applyEvent, createBuild } from "@/lib/builder/store"
import type { Db } from "@/lib/db/client"
import {
  buildNotice,
  chatgptRegistration,
  courseRequest,
} from "@/lib/db/schema"
import { lockGate, setupDal } from "@/test/dal"

import { GET, POST } from "./route"

// The build event stream's route (tasks T007): only the learner may read it
// or acknowledge notices.

const incoming = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => incoming.headers,
}))

const PASSCODE = "a-test-passcode-of-enough-length"
const AT = Date.parse("2026-12-01T09:00:00Z")

let db: Db
let close: () => void
beforeEach(() => {
  ;({ db, close } = setupDal())
  incoming.headers = new Headers()
})
afterEach(() => close())

function pausedBuild() {
  const requestId = randomUUID()
  db.insert(courseRequest)
    .values({ id: requestId, text: "Teach me tides", createdAt: AT })
    .run()
  db.insert(chatgptRegistration)
    .values({
      id: "r1",
      clientId: "oaiapp_r1",
      subject: "s",
      createdAt: AT,
      updatedAt: AT,
    })
    .run()
  createBuild(
    db,
    { id: "b1", requestId, origin: "app", registrationId: "r1" },
    AT
  )
  applyEvent(db, "b1", { type: "pause", reason: "access_lost" }, AT + 1)
}

const pending = () =>
  db.select().from(buildNotice).where(isNull(buildNotice.shownAt)).all()

describe("/api/builds/events", () => {
  it("refuses a visitor without the passcode", async () => {
    lockGate()
    const get = await GET(new Request("http://plato.test/api/builds/events"))
    expect(get.status).toBe(401)
    const post = await POST(
      new Request("http://plato.test/api/builds/events", {
        method: "POST",
        body: JSON.stringify({ ack: [1] }),
      })
    )
    expect(post.status).toBe(401)
  })

  it("streams events to the learner", async () => {
    lockGate()
    incoming.headers = new Headers({ authorization: `Bearer ${PASSCODE}` })
    pausedBuild()
    const abort = new AbortController()
    const res = await GET(
      new Request("http://plato.test/api/builds/events", {
        signal: abort.signal,
      })
    )
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toMatch(/^text\/event-stream/)
    const reader = res.body!.getReader()
    let text = ""
    while (!text.includes("event: notice")) {
      const { value } = await reader.read()
      text += new TextDecoder().decode(value)
    }
    abort.abort()
    expect(text).toContain("event: builds")
  })

  it("acknowledges notices, and rejects a malformed body", async () => {
    pausedBuild()
    const [n] = pending()
    const bad = await POST(
      new Request("http://plato.test/api/builds/events", {
        method: "POST",
        body: JSON.stringify({ ack: ["x"] }),
      })
    )
    expect(bad.status).toBe(400)
    const ok = await POST(
      new Request("http://plato.test/api/builds/events", {
        method: "POST",
        body: JSON.stringify({ ack: [n.id] }),
      })
    )
    expect(ok.status).toBe(204)
    expect(pending()).toEqual([])
  })
})
