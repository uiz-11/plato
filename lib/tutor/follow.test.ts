import { describe, expect, it } from "vitest"

import { keepOnShrink } from "./follow"

// D169: the lesson's area gets shorter, as when the phone's keyboard comes up.
describe("where the area scrolls when it gets shorter (D169)", () => {
  const base = {
    before: 700,
    after: 340,
    content: 2000,
    scrollTop: 1300,
    lastMessageTop: 800,
    following: false,
  }

  it("keeps what was at the bottom at the bottom", () => {
    // Bottom edge at 1300 + 700 = 2000 before; 1660 + 340 = 2000 after.
    expect(keepOnShrink(base)).toBe(1660)
  })

  it("keeps the bottom edge of a page scrolled up by the learner", () => {
    expect(keepOnShrink({ ...base, scrollTop: 400 })).toBe(760)
  })

  it("while following the writing, goes where D21 puts it for the new height", () => {
    // followTarget: min(end 1660, the learner's last message at 800).
    expect(keepOnShrink({ ...base, following: true })).toBe(800)
    expect(
      keepOnShrink({ ...base, following: true, lastMessageTop: 1900 })
    ).toBe(1660)
  })

  it("stays at the top of content shorter than the area", () => {
    expect(keepOnShrink({ ...base, content: 300, scrollTop: 0 })).toBe(0)
    expect(keepOnShrink({ ...base, content: 500, scrollTop: 0 })).toBe(160)
  })

  it("never goes past the end", () => {
    expect(keepOnShrink({ ...base, scrollTop: 1500 })).toBe(1660)
  })

  it("does not move when the area grows", () => {
    expect(
      keepOnShrink({ ...base, before: 340, after: 700, scrollTop: 600 })
    ).toBe(600)
  })
})
