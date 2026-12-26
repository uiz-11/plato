import { describe, expect, it } from "vitest"

import { clearGoneDrafts, isGone, openMarkKey, unsentIds } from "./gone"
import { goToToday, takeTodayMessage, TODAY_MESSAGE_KEY } from "./today-message"

// v2.3 D43, D45, D47, D48.

/** A Storage held in memory, as the browser's. */
function storage(entries: Record<string, string>): Storage {
  const m = new Map(Object.entries(entries))
  return {
    get length() {
      return m.size
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  }
}
const keys = (s: Storage) =>
  Array.from({ length: s.length }, (_, i) => s.key(i)).sort()

const A = "0b6c1f0e-4d1a-4f8e-9a8e-1c2d3e4f5a6b"
const B = "7e9d2c3b-5a4f-4e6d-8c7b-6a5f4e3d2c1b"

describe("isGone (D43)", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })

  it("is true for 404 with No such lesson", async () => {
    expect(await isGone(json(404, { error: "No such lesson" }))).toBe(true)
  })

  it("is false for a bare 404, another 404, and other statuses", async () => {
    expect(await isGone(new Response("Not Found", { status: 404 }))).toBe(false)
    expect(await isGone(json(404, { error: "No such action" }))).toBe(false)
    expect(await isGone(json(409, { error: "No such lesson" }))).toBe(false)
    expect(await isGone(json(200, { ok: true }))).toBe(false)
  })

  it("leaves the body for the caller to read", async () => {
    const res = json(404, { error: "No such lesson" })
    await isGone(res)
    expect(await res.json()).toEqual({ error: "No such lesson" })
  })
})

describe("clearGoneDrafts (D48)", () => {
  it("removes the drafts and last sends of lessons not in the list, and nothing else", () => {
    const s = storage({
      [`plato.v2.draft.${A}`]: "kept text",
      [`plato.v2.draft.${A}.send`]: "{}",
      [`plato.v2.draft.${B}`]: "gone text",
      [`plato.v2.draft.${B}.send`]: "{}",
      "plato.v2.draft.new": "a new subject's text",
      "plato.v2.draft.new.send": "{}",
      [openMarkKey(B)]: "1",
      "plato.v2.draft.l1": "not a lesson id's shape",
      "other.key": "x",
    })
    expect(clearGoneDrafts(s, new Set([A])).sort()).toEqual([
      `plato.v2.draft.${B}`,
      `plato.v2.draft.${B}.send`,
    ])
    expect(keys(s)).toEqual(
      [
        `plato.v2.draft.${A}`,
        `plato.v2.draft.${A}.send`,
        "plato.v2.draft.new",
        "plato.v2.draft.new.send",
        openMarkKey(B),
        "plato.v2.draft.l1",
        "other.key",
      ].sort()
    )
  })
})

describe("unsentIds (v3 D76)", () => {
  it("names each lesson with unsent text or a last send, once", () => {
    const s = storage({
      [`plato.v2.draft.${A}`]: "text",
      [`plato.v2.draft.${A}.send`]: "{}",
      [`plato.v2.draft.${B}.send`]: "{}",
      "plato.v2.draft.new": "a new subject's text",
      [openMarkKey("11111111-1111-4111-8111-111111111111")]: "1",
      "other.key": "x",
    })
    expect(unsentIds(s).sort()).toEqual([A, B].sort())
  })
})

describe("the message on Today (D47)", () => {
  it("is taken once, and the last one wins", () => {
    const kept = new Map<string, string>()
    globalThis.sessionStorage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    } as Storage
    const went: string[] = []
    const router = { replace: (href: string) => void went.push(href) }
    goToToday(router, "first")
    goToToday(router, "second")
    expect(went).toEqual(["/", "/"])
    expect([...kept]).toEqual([[TODAY_MESSAGE_KEY, "second"]])
    expect(takeTodayMessage()).toBe("second")
    expect(takeTodayMessage()).toBeNull()
    expect(kept.size).toBe(0)
  })
})
