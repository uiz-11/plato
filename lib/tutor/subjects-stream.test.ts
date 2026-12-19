import { describe, expect, it } from "vitest"

import { anyListenerCount, wakeLesson } from "./events"
import { subjectsEventStream } from "./subjects-stream"

// v2 T008, D86: a line at each wake-up of any lesson and one a minute; the
// stream lets go of its listener when the page goes.

const decoder = new TextDecoder()

describe("subjectsEventStream", () => {
  it("sends a line at each wake-up of any lesson and at each tick, and stops when the page goes", async () => {
    const abort = new AbortController()
    const before = anyListenerCount()
    const stream = subjectsEventStream({ signal: abort.signal, tickMs: 30 })
    const reader = stream.getReader()
    const read = async () => decoder.decode((await reader.read()).value)
    expect(await read()).toBe("event: open\ndata: {}\n\n")
    expect(anyListenerCount()).toBe(before + 1)
    wakeLesson("some-lesson")
    expect(await read()).toBe("event: change\ndata: {}\n\n")
    expect(await read()).toBe("event: tick\ndata: {}\n\n")
    abort.abort()
    expect(anyListenerCount()).toBe(before)
    expect((await reader.read()).done).toBe(true)
  })
})
