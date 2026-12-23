import { describe, expect, it } from "vitest"

import { htmlLang, langOf } from "./lang"

// v2.1 T003, D43.
describe("langOf", () => {
  it.each([
    ["Istio", "en"],
    ["Plato’s “title”…", "en"],
    ["…", "en"],
    ["“”", "en"],
    ["", "en"],
    ["入门", "zh-Hans"],
    ["Istio 入门", "zh-Hans"],
    ["𠮷", "zh-Hans"],
    ["Plato’s 入门", "zh-Hans"],
    ["こんにちは", "en"],
  ])("%j is %s", (text, want) => {
    expect(langOf(text)).toBe(want)
  })
  it("names the page's language", () => {
    expect(htmlLang("zh")).toBe("zh-Hans")
    expect(htmlLang("en")).toBe("en")
  })
})
