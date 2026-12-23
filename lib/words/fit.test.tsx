import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { keepEnd, splitDots, tailOf } from "./fit"

// v2.1 T003, D44, D45.
const NW = (s: string) => `<span class="whitespace-nowrap">${s}</span>`
const html = (n: unknown) => renderToStaticMarkup(<>{n as never}</>)

describe("keepEnd", () => {
  it.each([
    // [text, the tail that gets wrapped]
    ["学习 Istio 入门", "入门"],
    ["第 3 课（续）", "（续）"],
    ["入门。", "入门。"],
    ["你。", "你。"],
    ["这次先不讲：安装、配置、发布", "发布"],
    ["怎么安装…", "安装…"],
    ["他说“好”", "“好”"],
    ["好", "好"],
    ["我们一起学习", "学习"],
    ["Istio 入门 2", ""],
    ["学习 Istio", ""],
    ["Tailscale。", ""],
    ["Plain English", ""],
    ["", ""],
  ])("%j wraps %j", (text, tail) => {
    expect(tailOf(text)).toBe(tail)
    const out = html(keepEnd(text))
    expect(out).toBe(
      tail === "" ? text : text.slice(0, text.length - tail.length) + NW(tail)
    )
  })

  it("never ends on one Han character alone, beyond a lone one", () => {
    for (const t of ["连接 ChatGPT 账号", "你想学什么？", "找不到这节课"])
      expect(tailOf(t).replace(/[\p{P}\p{S}]/gu, "").length).toBeGreaterThan(1)
  })
})

describe("splitDots", () => {
  it("wraps each phrase and leaves the dot free", () => {
    expect(html(splitDots("第 1 课 · 12 月 3 日"))).toBe(
      `<span>${NW("第 1 课")}</span><span> · ${NW("12 月 3 日")}</span>`
    )
  })
  it("wraps a phrase with no dot whole", () => {
    expect(html(splitDots("约 15 分钟"))).toBe(NW("约 15 分钟"))
  })
  it("does the same for English", () => {
    expect(html(splitDots("Lesson 1 · Dec 3, 2025"))).toBe(
      `<span>${NW("Lesson 1")}</span><span> · ${NW("Dec 3, 2025")}</span>`
    )
  })
})
