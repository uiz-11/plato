import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { lesson } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { wakeLesson } from "../tutor/events"
import { seedV2 } from "../tutor/seed"
import { lessonEventStream } from "./stream"

// The stream's `deleted` event (v2.3 D41): sent, then the end, once the
// lesson is gone, whether at open or when it is woken.

let t: ReturnType<typeof createTestDb>
let abort: AbortController

beforeEach(() => {
  t = createTestDb()
  abort = new AbortController()
  seedV2(t.db, {
    subjects: [
      {
        id: "s1",
        name: "One",
        lessons: [{ id: "l1", number: 1, started: true }],
      },
    ],
  })
})
afterEach(() => {
  abort.abort()
  t.close()
})

/** Reads the stream as text until it ends or `ms` pass. */
async function readFor(stream: ReadableStream<Uint8Array>, ms: number) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let ended = false
  let cut = false
  const stop = setTimeout(() => {
    cut = true
    void reader.cancel()
  }, ms)
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      ended = !cut
      break
    }
    text += decoder.decode(value)
  }
  clearTimeout(stop)
  return { text, ended }
}

const open = (lessonId = "l1") =>
  lessonEventStream({
    db: t.db,
    lessonId,
    after: 0,
    signal: abort.signal,
    pingMs: 60_000,
  })

describe("the stream of a lesson that is gone (v2.3 D41)", () => {
  it("at open, sends deleted and ends", async () => {
    const { text, ended } = await readFor(open("gone"), 1000)
    expect(text).toBe("event: deleted\ndata: {}\n\n")
    expect(ended).toBe(true)
  })

  it("when woken after its subject is deleted, sends deleted and ends", async () => {
    const stream = open()
    const reading = readFor(stream, 2000)
    await new Promise((r) => setTimeout(r, 20))
    t.db.$client.prepare("DELETE FROM subject WHERE id = 's1'").run()
    wakeLesson("l1")
    const { text, ended } = await reading
    expect(text).toMatch(/^event: state\n/)
    expect(text.endsWith("event: deleted\ndata: {}\n\n")).toBe(true)
    expect(ended).toBe(true)
  })

  it("while the lesson is there, sends no deleted and stays open", async () => {
    const stream = open()
    const reading = readFor(stream, 300)
    t.db.update(lesson).set({ title: "Renamed" }).run()
    wakeLesson("l1")
    const { text, ended } = await reading
    expect(text).not.toContain("deleted")
    expect(ended).toBe(false)
  })
})
