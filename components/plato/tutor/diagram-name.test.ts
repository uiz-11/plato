import { describe, expect, it } from "vitest"

import type { Box } from "@/lib/tutor/pieces"
import { words } from "@/lib/words"

import { diagramName } from "./diagram"

// v2.1 T002: a diagram's name, from the list (B14), in both languages: the
// description, then its blue boxes in the tutor's order; a small box is said
// with the box it is in; with no blue box, only the description.
const boxes = (...b: Partial<Box>[]) => b as Box[]
const D = "Orders asks Maps."

describe("diagramName", () => {
  const blue = boxes(
    {
      words: "Orders",
      look: "focus",
      small: { words: "proxy", look: "focus" },
    },
    { words: "Maps" },
    { words: "Gateway", look: "focus" }
  )
  it("says the blue boxes in order, in English", () => {
    expect(diagramName(words("en"), D, blue)).toBe(
      "Orders asks Maps. In blue: Orders, proxy at Orders, Gateway."
    )
  })
  it("says them in Chinese", () => {
    expect(diagramName(words("zh"), "订单问地图。", blue)).toBe(
      "订单问地图。蓝色部分：Orders、Orders 里的 proxy、Gateway。"
    )
  })
  it("says only the description with no blue box", () => {
    const plain = boxes({ words: "Orders" }, { words: "Maps", look: "quiet" })
    expect(diagramName(words("en"), D, plain)).toBe(D)
    expect(diagramName(words("zh"), "订单问地图。", plain)).toBe("订单问地图。")
  })
})
