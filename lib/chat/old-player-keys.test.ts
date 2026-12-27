import { describe, expect, it } from "vitest"

import { clearOldPlayerKeys } from "./old-player-keys"

// v2 T011 D134: what the old player kept in the browser goes, v2's keys stay.

function fake(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
  }
}

describe("clearOldPlayerKeys", () => {
  it("removes the unsent answers, reading places and ticks of the old player, and nothing else", () => {
    const s = fake({
      "plato:draft:lesson:c1:l1:answer": "x",
      "plato:draft:note:c1": "y",
      "plato:draft:place:c1:l1": "z",
      "plato:short-check:lesson:c1:l1": "1",
      "plato.v2.draft.abc": "mine",
      "plato.v2.draft.abc.send": "mine",
      theme: "dark",
    })
    expect(clearOldPlayerKeys(s)).toBe(4)
    expect([...s.map.keys()].sort()).toEqual([
      "plato.v2.draft.abc",
      "plato.v2.draft.abc.send",
      "theme",
    ])
  })

  it("does nothing, and says so, when there is none", () => {
    const s = fake({ theme: "dark" })
    expect(clearOldPlayerKeys(s)).toBe(0)
    expect(s.map.size).toBe(1)
  })
})
