import { describe, expect, it } from "vitest"

import { words } from "@/lib/words"

import { lessonHeader, lessonTitle } from "./title"

// The lesson page's header in both languages (v2.1 D20): a name from the
// tutor is shown as it is; the words around it are the list's.
describe("lessonTitle", () => {
  it.each([
    ["en", null, 1, false, "New subject"],
    ["zh", null, 1, false, "新课程"],
    ["en", "Istio", 1, false, "Istio"],
    ["zh", "Istio", 1, false, "Istio"],
    ["en", "Istio", 2, true, "Istio · Lesson 2"],
    ["zh", "Istio", 2, true, "Istio · 第 2 课"],
    ["zh", "服务网格", 2, true, "服务网格 · 第 2 课"],
  ] as const)(
    "%s, %s, lesson %s, started %s",
    (lang, name, n, started, want) => {
      expect(lessonTitle(words(lang), name, n, started)).toBe(want)
    }
  )
})

// v2.1 D46: the name is cut on its own, so the number stays whole.
describe("lessonHeader", () => {
  it.each([
    ["en", null, 1, false, "New subject", ""],
    ["zh", null, 1, false, "新课程", ""],
    ["en", "Istio", 1, false, "Istio", ""],
    ["en", "Istio", 2, true, "Istio", " · Lesson 2"],
    ["zh", "服务网格", 12, true, "服务网格", " · 第 12 课"],
    ["zh", "A".repeat(60), 3, true, "A".repeat(60), " · 第 3 课"],
  ] as const)(
    "%s, %s, lesson %s, started %s",
    (lang, name, n, started, head, rest) => {
      const w = words(lang)
      const h = lessonHeader(w, name, n, started)
      expect(h).toEqual({ name: head, rest })
      expect(h.name + h.rest).toBe(lessonTitle(w, name, n, started))
    }
  )
})
