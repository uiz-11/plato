import { describe, expect, it } from "vitest"

import { fallbackId, ID_PATTERN, idFor, makeId } from "./draft"
import { followTarget, stopsFollowing } from "./follow"

describe("the id of a send (D18)", () => {
  let n = 0
  const make = () => `id-${++n}-xxxxxx`
  it("is made fresh for a text that was not sent before", () => {
    const a = idFor(null, "x", make)
    expect(a).toEqual({ id: "id-1-xxxxxx", sent: "x" })
  })
  it("is used again only for exactly the same text", () => {
    const a = idFor(null, "x", make)
    expect(idFor(a, "x", make)).toBe(a)
    const b = idFor(a, "y", make)
    expect(b.id).not.toBe(a.id)
    expect(b.sent).toBe("y")
    // Back to the first text: a new id, not the old one.
    expect(idFor(b, "x", make).id).not.toBe(a.id)
  })
  it("meets the server's rule, by either way of making it", () => {
    expect(
      makeId({
        getRandomValues: (b: Uint8Array) => b,
        randomUUID: () => crypto.randomUUID(),
      })
    ).toMatch(ID_PATTERN)
    const noUuid = { getRandomValues: crypto.getRandomValues.bind(crypto) }
    const id = makeId(noUuid)
    expect(id).toMatch(/^m-[0-9a-f]{32}$/)
    expect(id).toMatch(ID_PATTERN)
    expect(fallbackId()).toMatch(ID_PATTERN)
    expect(fallbackId()).not.toBe(fallbackId())
  })
})

describe("following the writing (D21)", () => {
  it("goes to the end of a short answer", () => {
    expect(
      followTarget({
        window: 600,
        content: 900,
        lastMessageTop: 500,
        scrollTop: 0,
      })
    ).toBe(300)
  })
  it("never goes past the learner's last message in a long answer", () => {
    expect(
      followTarget({
        window: 600,
        content: 3000,
        lastMessageTop: 500,
        scrollTop: 0,
      })
    ).toBe(500)
  })
  it("has nothing to scroll when the page is shorter than the window", () => {
    expect(
      followTarget({
        window: 600,
        content: 300,
        lastMessageTop: 100,
        scrollTop: 0,
      })
    ).toBe(0)
  })
  it("stops for a scroll up, and not for the page's own moves down", () => {
    expect(stopsFollowing(500, 200)).toBe(true)
    expect(stopsFollowing(500, 500)).toBe(false)
    expect(stopsFollowing(500, 700)).toBe(false)
  })
})
