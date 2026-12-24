import { describe, expect, it } from "vitest"

import { matcher } from "./match"
import { pageKey } from "./same-page"

// look_in_kept's match rule (v2.4 decisions D20), from QA's case list, and
// the same-page rule (D29).

const P: Record<string, string> = {
  P1: "The Moon's gravity raises two tidal bulges, so most coasts see two high tides about every 24 hours and 50 minutes.",
  P2: "Spring tides happen when the Sun and Moon line up; they have nothing to do with the season.",
  P3: "潮汐主要由月球的引力引起，大多数海岸每天有两次高潮。",
  P4: "大潮出现在太阳、月球和地球大致排成一线的时候，和春天无关。",
  P5: "A Kubernetes Pod is the smallest deployable unit; the kubelet restarts a failed container.",
  P6: "Istio 用 sidecar 代理（Envoy）拦截进出 Pod 的流量。",
  P7: "C++ templates are instantiated at compile time.",
  P8: "In 1887 the Michelson–Morley experiment found no ether drift; the naïve reading of the result was wrong.",
  P9: "The season starts in March.",
  P10: "The release notes list each change.",
  P11: "カラスは黒い鳥です。",
}
const found = (query: string, passages: Record<string, string> = P) => {
  const match = matcher(query)
  return Object.keys(passages).filter((id) => match?.(passages[id]))
}

describe("the match rule", () => {
  it.each([
    ["two high tides", "P1"],
    ["tides moon gravity", "P1"],
    ["SPRING TIDES", "P2"],
    ["high tide", "P1"],
    ["moon gravity", "P1"],
    ["ｋｕｂｅｌｅｔ　ｒｅｓｔａｒｔｓ", "P5"],
    ["两次高潮", "P3"],
    ["潮汐 月球", "P3"],
    ["月球引力", "P3"],
    ["Istio sidecar 代理", "P6"],
    ["Pod流量", "P6"],
    ["（Envoy）", "P6"],
    ["c++ templates", "P7"],
    ["Michelson-Morley", "P8"],
    ["naive reading", "P8"],
    ["1887 experiment", "P8"],
    ["カラス", "P11"],
  ])("%s finds %s", (query, id) => {
    expect(found(query)).toContain(id)
  })

  it.each([
    ["潮汐", "潮 汐主要由月球引起。"],
    ["潮汐", "潮\n汐主要由月球引起。"],
    ["high tides", "two high\ntides a day"],
    ["gravity", "the Moon's grav\u00adity"],
    // Either way: a plural in the query, a singular in the passage.
    ["high tides", "a high tide"],
    ["boxes", "one box"],
  ])("%s is found across breaks: %j", (query, passage) => {
    expect(matcher(query)?.(passage)).toBeTruthy()
  })

  it.each(["photosynthesis in leaves", "光合作用", "art", "lease"])(
    "%s finds nothing",
    (query) => {
      expect(found(query)).toEqual([])
    }
  )

  it.each([
    ["notes", "It does not rain."],
    ["sites", "Sit down."],
    ["planes", "The plan holds."],
    ["plan", "Two planes."],
  ])("%s is no plural of a word in %j", (query, passage) => {
    expect(matcher(query)!(passage)).toBeNull()
  })

  it.each([
    ["box", "two boxes"],
    ["branches", "one branch"],
    ["hero", "two heroes"],
  ])("%s keeps its -es plural in %j", (query, passage) => {
    expect(matcher(query)!(passage)).toBeTruthy()
  })

  it("needs every word, whole, and keeps kana's marks", () => {
    expect(found("大气压力")).toEqual([])
    expect(found("4 hours")).not.toContain("P1")
    expect(found("ガラス")).not.toContain("P11")
    expect(found("tides photosynthesis")).toEqual([])
  })

  it.each(["", "   ", "。，？", "the of and", "的 了 是", "%", "_", ".*", "("])(
    "%j has no word to look for",
    (query) => {
      expect(matcher(query)).toBeNull()
    }
  )

  it("takes a query's signs as text", () => {
    expect(found("[k1]")).toEqual([])
  })

  it("says whether a passage holds the whole query", () => {
    expect(matcher("ebb current")!("The ebb current runs.")).toEqual({
      whole: true,
    })
    expect(matcher("ebb current")!("A current of the ebb.")).toEqual({
      whole: false,
    })
  })
})

describe("the same page", () => {
  const page = "https://example.com/a/b?x=1"

  it.each([
    "http://example.com/a/b?x=1",
    "https://WWW.Example.com/a/b?x=1",
    "https://example.com/a/b?x=1#part",
    "https://example.com/a/b/?x=1",
    "https://example.com/a/b?x=1&utm_source=openai",
    "https://example.com:443/a/b?x=1",
  ])("%s", (address) => {
    expect(pageKey(address)).toBe(pageKey(page))
  })

  it.each([
    "https://example.com/a/c?x=1",
    "https://example.com/a/b?x=2",
    "https://example.org/a/b?x=1",
    "https://example.com/a/b?x=1&utm_source=other",
    "https://example.com/A/b?x=1",
  ])("not %s", (address) => {
    expect(pageKey(address)).not.toBe(pageKey(page))
  })

  it("has none for no address", () => {
    expect(pageKey("not an address")).toBeNull()
  })
})
