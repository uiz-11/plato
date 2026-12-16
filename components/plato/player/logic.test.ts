import { describe, expect, it, vi } from "vitest"

import {
  chooseDraft,
  exclusiveRunner,
  parseReadPlace,
  readSectionReached,
  resumeWords,
} from "./logic"

describe("chooseDraft", () => {
  const draft = (text: string, updatedAt: number) => ({
    key: "recall:c:l",
    text,
    updatedAt,
  })

  it.each([
    ["neither", null, null, null],
    ["only local", draft("a", 1), null, "a"],
    ["only server", null, draft("b", 1), "b"],
    ["a newer local copy", draft("a", 2), draft("b", 1), "a"],
    ["an older local copy", draft("a", 1), draft("b", 2), "b"],
    // Same time: the server's copy is what this local one became.
    ["copies from the same moment", draft("a", 1), draft("b", 1), "b"],
  ])("%s", (_, local, server, want) => {
    expect(chooseDraft(local, server)?.text ?? null).toBe(want)
  })
})

describe("exclusiveRunner", () => {
  it("drops a call made while another runs", async () => {
    const onBusy = vi.fn()
    const run = exclusiveRunner(onBusy)
    let release!: () => void
    const first = run(() => new Promise<void>((r) => (release = r)))
    const second = vi.fn(async () => {})
    expect(await run(second)).toBe(false)
    expect(second).not.toHaveBeenCalled()
    release()
    expect(await first).toBe(true)
    expect(onBusy.mock.calls).toEqual([[true], [false]])
    // Free again once the first is done.
    expect(await run(second)).toBe(true)
    expect(second).toHaveBeenCalledOnce()
  })

  it("frees itself when a task throws", async () => {
    const run = exclusiveRunner(() => {})
    await expect(
      run(async () => {
        throw new Error("redirect")
      })
    ).rejects.toThrow("redirect")
    expect(await run(async () => {})).toBe(true)
  })
})

describe("parseReadPlace (v1.3 D24)", () => {
  it("reads a whole number below the section count", () => {
    expect(parseReadPlace("0", 5)).toBe(0)
    expect(parseReadPlace("4", 5)).toBe(4)
  })

  it.each([null, undefined, "", "abc", "-1", "99", "5", "1.5", " 2", "2 "])(
    "opens at the top for %j",
    (text) => {
      expect(parseReadPlace(text, 5)).toBeNull()
    }
  )
})

describe("resumeWords (v1.6 FR-009)", () => {
  it.each([
    [-1, "Picking up where you stopped"],
    [0, "Picking up where you stopped"],
    [1, "You stopped here yesterday"],
    [2, "You stopped here 2 days ago"],
    [40, "You stopped here 40 days ago"],
  ])("%i days", (days, words) => {
    expect(resumeWords(days)).toBe(words)
  })
})

describe("readSectionReached (v1.3 D21)", () => {
  const tops = [100, 400, 700]

  it("is the last heading at or above the line", () => {
    expect(readSectionReached(tops, 399, false)).toBe(0)
    expect(readSectionReached(tops, 400, false)).toBe(1)
    expect(readSectionReached(tops, 401, false)).toBe(1)
    expect(readSectionReached([-900, -300, 50], 250, false)).toBe(2)
  })

  it("is none above the first heading", () => {
    expect(readSectionReached(tops, 99, false)).toBeNull()
    expect(readSectionReached([], 500, true)).toBeNull()
  })

  it("is the last section at the end of a page that can scroll", () => {
    expect(readSectionReached(tops, 99, true)).toBe(2)
  })
})
