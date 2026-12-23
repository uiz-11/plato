import { describe, expect, it } from "vitest"

import { words } from "./index"
import { aroundLink, beforeEndLink } from "./link"

// v2.1 T002, D29: a sentence that holds a link is cut around the link's own
// words, in each language; a sentence without them is refused.

describe.each(["en", "zh"] as const)(
  "the sentences with a link, in %s",
  (lang) => {
    const w = words(lang)
    it.each([
      "connections.yourNotesStayToFully",
      "connections.toFullyRevokeAccessRemove",
      "connections.chatgptCantShowUsageOr",
    ] as const)("%s holds the ChatGPT settings link once", (key) => {
      const [before, after] = aroundLink(
        w[key],
        w["connections.chatgptSettings"]
      )
      expect(before + w["connections.chatgptSettings"] + after).toBe(w[key])
      expect(before).not.toBe("")
    })

    it("the usage limit sentence ends with Manage usage", () => {
      const s = w["connections.youveReachedAUsageLimit"]
      expect(
        beforeEndLink(s, w["connections.manageUsage"]) +
          w["connections.manageUsage"]
      ).toBe(s)
    })
  }
)

describe("the refusals", () => {
  it("a sentence without the link's words", () => {
    expect(() => aroundLink("Nothing here", "ChatGPT settings")).toThrow(
      /has no/
    )
  })
  it("a sentence that does not end with the link's words", () => {
    expect(() => beforeEndLink("Manage usage now", "Manage usage")).toThrow(
      /does not end/
    )
  })
})
