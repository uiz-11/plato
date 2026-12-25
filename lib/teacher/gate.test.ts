import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import { GET as lessonEvents } from "@/app/api/lessons/[id]/events/route"
import { getLessonPage } from "@/lib/dal/lesson-page"
import { getDb } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { entry, lesson, picture, subject, turn } from "@/lib/db/schema"
import { insertPictures } from "@/lib/teacher/pictures"
import { jpeg, png } from "@/test/pictures"

// v3 T003, D45: every address of the chat, found in the folder, is not there
// without the test hooks and changes nothing.

let unlocked = true
vi.mock("@/lib/auth/learner", () => ({ isLearner: async () => unlocked }))

const root = resolve("app/api/chat")
const routes = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith("route.ts"))
  .sort()

const dir = mkdtempSync(join(tmpdir(), "plato-gate-"))
beforeAll(() => {
  vi.stubEnv("PLATO_DB_PATH", join(dir, "plato.db"))
  migrate(getDb())
})
afterAll(() => {
  getDb().$client.close()
  rmSync(dir, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

const rows = () =>
  [subject, lesson, entry, turn].map((t) => getDb().select().from(t).all())

async function call(file: string, method: "GET" | "POST", id: string) {
  const path = `/api/chat/${relative(".", file.replace(/\/?route\.ts$/, ""))}`
  const handlers = await import(join(root, file))
  const handler = handlers[method] as (
    request: Request,
    context: object
  ) => Promise<Response>
  return handler(
    new Request(`http://plato${path.replace("[id]", id)}`, {
      method,
      body:
        method === "POST"
          ? JSON.stringify({ id: "page-id-gate", text: "words" })
          : undefined,
    }),
    { params: Promise.resolve({ id, action: "say", picture: "1" }) }
  )
}

describe("the gate (D45)", () => {
  it("lists every address", () => {
    expect(routes).toEqual([
      "[id]/[action]/route.ts",
      "[id]/events/route.ts",
      "[id]/messages/route.ts",
      "[id]/pictures/[picture]/route.ts",
      "gone/route.ts",
      "route.ts",
    ])
  })

  it.each(routes)("answers not-found at %s without the hooks", async (file) => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    const made = await call("route.ts", "POST", "")
    const { lessonId } = await made.json()
    vi.stubEnv("PLATO_TEST_HOOKS", "")
    const before = rows()
    const handlers = await import(join(root, file))
    const methods = (["GET", "POST"] as const).filter((m) => m in handlers)
    expect(methods).toHaveLength(1)
    const answer = await call(file, methods[0], lessonId)
    expect(answer.status).toBe(404)
    expect(rows()).toEqual(before)
  })

  it.each(routes)(
    "asks for the passcode at %s with the hooks",
    async (file) => {
      vi.stubEnv("PLATO_TEST_HOOKS", "1")
      const made = await call("route.ts", "POST", "")
      const { lessonId } = await made.json()
      const before = rows()
      const handlers = await import(join(root, file))
      const method = (["GET", "POST"] as const).find((m) => m in handlers)!
      unlocked = false
      try {
        expect((await call(file, method, lessonId)).status).toBe(401)
      } finally {
        unlocked = true
      }
      expect(rows()).toEqual(before)
    }
  )
})

describe("a picture's address (D87)", () => {
  it("shows a picture that is there, unless the gate or the passcode shuts it", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    const { lessonId } = await (await call("route.ts", "POST", "")).json()
    const [row] = getDb()
      .insert(entry)
      .values({
        lessonId,
        who: "learner",
        kind: "text",
        body: '{"text":""}',
        createdAt: 0,
      })
      .returning({ id: entry.id })
      .all()
    const data = png(4, 3)
    const small = jpeg(4, 3)
    insertPictures(getDb(), row.id, [
      { type: "image/png", width: 4, height: 3, data, small },
    ])
    const route = await import("@/app/api/chat/[id]/pictures/[picture]/route")
    const id = String(getDb().select().from(picture).get()!.id)
    const get = (chat = lessonId, query = "") =>
      route.GET(new Request(`http://plato/x${query}`), {
        params: Promise.resolve({ id: chat, picture: id }),
      })
    const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer())
    const whole = await get()
    expect(whole.status).toBe(200)
    expect(Object.fromEntries(whole.headers)).toMatchObject({
      "content-type": "image/png",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    })
    expect(await bytes(whole)).toEqual(data)
    const copy = await get(lessonId, "?small")
    expect(copy.headers.get("content-type")).toBe("image/jpeg")
    expect(await bytes(copy)).toEqual(small)
    expect((await get("another")).status).toBe(404)

    unlocked = false
    expect((await get()).status).toBe(401)
    unlocked = true
    vi.stubEnv("PLATO_TEST_HOOKS", "")
    expect((await get()).status).toBe(404)
  })
})

describe("a lesson's page and stream (D43)", () => {
  it("do not find a chat", async () => {
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    const { lessonId } = await (await call("route.ts", "POST", "")).json()
    expect(getLessonPage(lessonId)).toBeNull()
    const abort = new AbortController()
    const answer = await lessonEvents(
      new Request("http://plato/", { signal: abort.signal }),
      { params: Promise.resolve({ id: lessonId }) }
    )
    abort.abort()
    expect(answer.status).toBe(404)
  })
})
