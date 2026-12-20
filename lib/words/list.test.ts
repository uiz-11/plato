import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { LIST, words } from "@/lib/words"
import { fn, line } from "@/lib/words/kinds"
import { checkList, texts, type Entry } from "@/test/word-rules"

// v2.1 T001 (SC-006, D1 to D6, D14): the list in code and the wireframes' B
// are the same lines, both ways; and each line keeps the writing rules.

const PAGE = join(process.cwd(), "docs/v2.1/wireframes/details.html")

type Row = { section: string; kind: string; en: string; zh: string }

const strip = (s: string) =>
  s
    .replace(/<span class="n">[\s\S]*?<\/span>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()

/** Every row of B1 to B15 on the page. */
function rowsOfB(): Row[] {
  const html = readFileSync(PAGE, "utf8")
  const rows: Row[] = []
  for (const part of html
    .split(/<h3 id="(B\d+)">/)
    .slice(1)
    .reduce<[string, string][]>(
      (acc, x, i, all) => (i % 2 === 0 ? [...acc, [x, all[i + 1]]] : acc),
      []
    )) {
    const [section, body] = part
    const table = body.split(/<h[23]/)[0]
    for (const tr of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(
        (c) => strip(c[1])
      )
      if (cells[0] === "English") continue
      rows.push({ section, en: cells[0], zh: cells[1], kind: cells[2] ?? "" })
    }
  }
  return rows
}

/** Rows that are not lines: a rule, or what stays as it is (D4). */
const NOT_LINES = [
  { section: "B1", en: "The phone’s own keyboard" },
  { section: "B13", en: "A note’s title · Plato" },
  { section: "B13", en: "Any other page" },
  {
    section: "B15",
    en: "Plato, ChatGPT, Tailscale, a subject’s own title, what the tutor writes, what the learner writes, ChatGPT’s own pages",
  },
]

/** Rows of two lines joined by " / ", each half a line of its own (D5). */
const SPLIT = [
  { section: "B5", en: "About 1 min / About 59 min" },
  { section: "B5", en: "About 1 hr / About 1 hr 30 min" },
  { section: "B7", en: "English / 中文" },
  { section: "B14", en: "Switch to dark / Switch to light" },
  { section: "B14", en: "Send / Stop" },
]

const triple = (kind: string, en: string, zh: string) =>
  JSON.stringify([kind, en, zh])

/** What the page says, as a set of (kind, English, Chinese). */
function pageTriples(rows: Row[]): Set<string> {
  const out = new Set<string>()
  for (const r of rows) {
    if (NOT_LINES.some((n) => n.section === r.section && n.en === r.en))
      continue
    const split = SPLIT.some((n) => n.section === r.section && n.en === r.en)
    const en = split ? r.en.split(" / ") : [r.en]
    const zh = split ? r.zh.split(" / ") : [r.zh]
    expect(zh.length).toBe(en.length)
    en.forEach((e, i) => out.add(triple(r.kind, e, zh[i])))
  }
  return out
}

/** What the list says: a line's own triple, or one for each sample. */
function listTriples(list: Record<string, Entry>): Set<string> {
  const out = new Set<string>()
  for (const e of Object.values(list)) {
    if ("samples" in e) {
      const f = e as unknown as {
        kind: string
        en: (...a: unknown[]) => string
        zh: (...a: unknown[]) => string
        samples: unknown[][]
      }
      for (const a of f.samples) out.add(triple(f.kind, f.en(...a), f.zh(...a)))
    } else out.add(triple(e.kind, e.en, e.zh))
  }
  return out
}

describe("the list and the wireframes' B", () => {
  const rows = rowsOfB()

  it("B has the sections B1 to B15", () => {
    expect([...new Set(rows.map((r) => r.section))]).toEqual(
      Array.from({ length: 15 }, (_, i) => `B${i + 1}`)
    )
  })

  it("skips exactly the listed rows, and no other has a dash or a rule", () => {
    const skipped = rows.filter(
      (r) => r.zh === "–" || r.zh.startsWith("<") || r.section === "B15"
    )
    expect(skipped.map((r) => ({ section: r.section, en: r.en }))).toEqual(
      NOT_LINES
    )
  })

  it("splits exactly the listed rows, and no other has ' / '", () => {
    const joined = rows.filter((r) => r.en.includes(" / "))
    expect(joined.map((r) => ({ section: r.section, en: r.en }))).toEqual(SPLIT)
    for (const r of joined)
      expect(r.zh.split(" / ").length).toBe(r.en.split(" / ").length)
  })

  it("every line of B is in the list, with its kind", () => {
    const have = listTriples(LIST)
    const missing = [...pageTriples(rows)].filter((t) => !have.has(t))
    expect(missing).toEqual([])
  })

  it("every line of the list is in B", () => {
    const page = pageTriples(rows)
    const extra = [...listTriples(LIST)].filter((t) => !page.has(t))
    expect(extra).toEqual([])
  })

  it("fails on a line missing from the list and on one that B lacks", () => {
    const fewer = { ...LIST } as Record<string, Entry>
    delete fewer["lesson.send"]
    expect(
      [...pageTriples(rows)].filter((t) => !listTriples(fewer).has(t))
    ).toHaveLength(1)
    const more = { ...LIST, extra: line("Button", "Extra", "多") }
    expect(
      [...listTriples(more as Record<string, Entry>)].filter(
        (t) => !pageTriples(rows).has(t)
      )
    ).toHaveLength(1)
  })

  it("keys are unique and read like a group.name", () => {
    for (const k of Object.keys(LIST))
      expect(k).toMatch(/^[a-z]\w*\.[a-z]\w*$/i)
  })
})

describe("the functions", () => {
  it("write the lengths and days of B5", () => {
    const w = words("en")
    const z = words("zh")
    expect(w["today.about"](59)).toBe("About 59 min")
    expect(w["today.about"](60)).toBe("About 1 hr")
    expect(w["today.about"](90)).toBe("About 1 hr 30 min")
    expect(z["today.about"](90)).toBe("约 1 小时 30 分钟")
    expect(w["subject.lessonDay"](1, { month: 12, day: 3 })).toBe(
      "Lesson 1 · Dec 3"
    )
    expect(z["subject.lessonDay"](1, { year: 2025, month: 12, day: 30 })).toBe(
      "第 1 课 · 2025 年 12 月 30 日"
    )
    expect(z["subject.lessonDay"](2, "today")).toBe("第 2 课 · 今天")
    expect(w["preferences.tooLong"](1)).toBe(
      "Too long by 1 character. Shorten it to save."
    )
    expect(z["preferences.tooLong"](143)).toBe("超出 143 字，请删减后保存")
  })
})

describe("the writing rules (FR-005)", () => {
  it("the real list breaks none", () => {
    expect(checkList()).toEqual([])
  })

  const bad: [string, string, Entry][] = [
    [
      "space between Chinese and a Latin word or number",
      "a",
      line("Title", "x", "第1课"),
    ],
    [
      "space between Chinese and a Latin word or number",
      "b2",
      line("Title", "x", "ChatGPT额度"),
    ],
    [
      "space between Chinese and a Latin word or number",
      "b",
      line("Title", "x", "用ChatGPT"),
    ],
    [
      "no space next to a full-width mark",
      "c",
      line("Title", "x", "你好， ChatGPT"),
    ],
    [
      "no space next to a full-width mark",
      "d",
      line("Title", "x", "ChatGPT ，你好"),
    ],
    ["full-width marks only", "e", line("Message", "x", "失败,请重试")],
    ["full-width marks only", "f2", line("Title", "x", "点 '设置'")],
    ["full-width marks only", "f", line("Message", "x", "失败(请重试)")],
    ["one ellipsis, written as …", "g", line("State", "x", "加载中...")],
    ["one ellipsis, written as …", "h", line("State", "x", "加载中……")],
    ["one ellipsis, written as …", "i", line("State", "x", "加载…中…")],
    ["no 订阅", "j", line("Title", "x", "订阅")],
    ["no 您", "k", line("Title", "x", "请您等待")],
    ["full stop exactly on a Sentence", "l", line("Message", "x", "已保存。")],
    ["full stop exactly on a Sentence", "m", line("Sentence", "x", "已保存")],
    [
      "space between Chinese and a Latin word or number",
      "n",
      fn(
        "State",
        (n: number) => `${n}`,
        (n) => `第${n}课`,
        [[1]]
      ),
    ],
  ]
  it.each(bad)("reports %s", (rule, key, entry) => {
    const found = checkList({ [key]: entry })
    expect(found.map((v) => v.rule)).toContain(rule)
    expect(found.every((v) => v.key === key)).toBe(true)
  })

  it("leaves a web address and a good line alone", () => {
    expect(
      checkList({
        a: line("Button", "x", "打开 istio.io"),
        b: line("Sentence", "x", "点“开始学习”，选下一步学什么。"),
        c: line("State", "x", "打字或语音输入…"),
        d: line("State", "x", "用 don't 的方式"),
      })
    ).toEqual([])
  })

  it("texts gives one per sample", () => {
    expect(texts(LIST["today.about"])).toHaveLength(5)
  })
})
