import Database from "better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

// v2.1 T003, SC-005: Chinese fits where English fits, in Chromium and in
// Playwright's WebKit (tagged @webkit), drawn on one page (app/test/fit) at the
// widths of a phone and a little more (300 to 430 px). D49: the runner draws
// Chinese in one known CJK font, and each sweep records which one and fails
// when it is not a CJK font, after two positive controls.

const PAGE = "/test/fit"
const WIDTHS = Array.from({ length: 27 }, (_, i) => 300 + i * 5)
const SIZES = [14, 16]

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}
test.beforeEach(() => setStored("zh"))
test.afterEach(() => setStored("en"))

/** The browser-side helpers: a box's characters grouped by the line they are on. */
const HELPERS = `
  window.__lines = (el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const lines = []
    let prev = Infinity
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent
      for (let i = 0; i < t.length; ) {
        const len = t.codePointAt(i) > 0xffff ? 2 : 1
        const r = document.createRange()
        r.setStart(n, i)
        r.setEnd(n, i + len)
        const rect = r.getClientRects()[0]
        if (rect) {
          if (lines.length === 0 || rect.left < prev - 1) lines.push("")
          lines[lines.length - 1] += t.slice(i, i + len)
          prev = rect.left
        }
        i += len
      }
    }
    return lines
  }
  window.__set = async (width, size) => {
    document.documentElement.style.setProperty("--w", width + "px")
    document.documentElement.style.fontSize = size + "px"
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  }
`

async function open(page: Page) {
  // WebKit on Linux does not send a Secure cookie to http://127.0.0.1 (Chromium
  // and WebKit on macOS do), so the learner's cookie is set again without it;
  // the server does not look at the flag.
  const ctx = page.context()
  await ctx.addCookies(
    (await ctx.cookies()).map((c) => ({ ...c, secure: false }))
  )
  await page.goto(PAGE)
  await page.addScriptTag({ content: HELPERS })
  await page.evaluate(() => document.fonts.ready)
}

/** Every font request the page made (the Geist file and nothing else). */
const fontRequests = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  const urls: string[] = []
  fontRequests.set(page, urls)
  page.on("request", (r) => {
    if (r.resourceType() === "font") urls.push(r.url())
  })
})

const CJK =
  /CJK|PingFang|YaHei|Hiragino|Heiti|Source Han|WenQuanYi|SimSun|Noto Sans (SC|JP)|Droid Sans Fallback/i

/** Two controls and the record of the font (D49). Fails the sweep that runs on a runner with no CJK font. */
async function chineseFontControls(page: Page, browserName: string) {
  // 1. Ten Chinese characters are wider than ten English ones in the same box.
  await page.evaluate(() =>
    (
      window as never as { __set: (w: number, s: number) => Promise<void> }
    ).__set(400, 16)
  )
  const widths = await page.evaluate(() => {
    const w = (id: string) => {
      const el = document.getElementById(id)!
      const r = document.createRange()
      r.selectNodeContents(el)
      return r.getBoundingClientRect().width
    }
    return { zh: w("zh-title"), en: w("en-title") }
  })
  expect(
    widths.zh,
    "ten Chinese characters vs ten English ones"
  ).toBeGreaterThan(widths.en)
  // 2. The canvas pixels of 汉 differ from those of the missing-glyph box (U+FFFF),
  // and are not empty.
  const pixels = await page.evaluate(() => {
    const draw = (ch: string) => {
      const c = document.createElement("canvas")
      c.width = c.height = 64
      const g = c.getContext("2d")!
      const family = getComputedStyle(
        document.getElementById("zh-title")!
      ).fontFamily
      g.font = `48px ${family}`
      g.fillText(ch, 4, 50)
      return Array.from(g.getImageData(0, 0, 64, 64).data).join(",")
    }
    const han = draw("汉")
    const missing = draw("\uFFFF")
    const blank = draw(" ")
    return { differs: han !== missing, drawn: han !== blank }
  })
  expect(pixels.drawn, "汉 draws something").toBe(true)
  expect(pixels.differs, "汉 is not the missing-glyph box").toBe(true)
  // The font, in Chromium from the DevTools; in WebKit the canvas control is the record.
  if (browserName === "chromium") {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("DOM.enable")
    await cdp.send("CSS.enable")
    const { root } = await cdp.send("DOM.getDocument")
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: "#zh-title",
    })
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId })
    const names = fonts.map((f) => f.familyName)
    test.info().annotations.push({
      type: "chinese font",
      description: names.join(", "),
    })
    expect(
      names.some((n) => CJK.test(n)),
      `Chinese drawn in ${names.join(", ")}`
    ).toBe(true)
  } else {
    test.info().annotations.push({
      type: "chinese font",
      description: "WebKit: canvas control (汉 is not the missing-glyph box)",
    })
  }
}

type Win = {
  __set: (w: number, s: number) => Promise<void>
  __lines: (e: Element) => string[]
}

test("@webkit Chinese is drawn in a CJK font, not boxes", async ({
  page,
  browserName,
}) => {
  await open(page)
  await chineseFontControls(page, browserName)
})

test("@webkit no Title line ends with one Chinese character alone, and without the helper some do", async ({
  page,
  browserName,
}) => {
  await open(page)
  await chineseFontControls(page, browserName)
  const alone = /^[\p{Ps}\p{Pi}]*\p{Script=Han}[\p{P}\p{S}]*$/u
  const failures: Record<"helper" | "bare", Set<string>> = {
    helper: new Set(),
    bare: new Set(),
  }
  let boxes = 0
  for (const size of SIZES)
    for (const w of WIDTHS) {
      const rows = await page.evaluate(
        async ([w, size]) => {
          const win = window as unknown as Win
          await win.__set(w, size)
          return [...document.querySelectorAll("#titles [data-key]")].map(
            (el) => ({
              key: el.getAttribute("data-key")!,
              mode: el.getAttribute("data-mode")!,
              lines: win.__lines(el),
            })
          )
        },
        [w, size] as const
      )
      for (const r of rows) {
        boxes++
        const last = r.lines.at(-1)?.trim() ?? ""
        if (r.lines.length > 1 && alone.test(last))
          failures[r.mode as "helper" | "bare"].add(`${r.key} @${w}/${size}`)
      }
    }
  expect(boxes).toBeGreaterThan(SIZES.length * WIDTHS.length * 20)
  expect([...failures.helper]).toEqual([])
  // The control: the 这次先不讲 line, without the helper, fails at some width.
  expect(
    [...failures.bare].filter((f) => f.startsWith("extra#4")).length,
    browserName
  ).toBeGreaterThan(0)
})

test("@webkit 第 1 课, 12 月 3 日, 2025 年 12 月 3 日 and 约 15 分钟 never break inside, and do without their span", async ({
  page,
}) => {
  await open(page)
  const broke: Record<string, Record<string, Set<number>>> = {}
  for (const w of WIDTHS) {
    const rows = await page.evaluate(
      async ([w]) => {
        const win = window as unknown as Win
        await win.__set(w, 14)
        return [...document.querySelectorAll("#phrases [data-phrase]")].map(
          (el) => {
            const lines = win.__lines(
              el.querySelector("[data-p]")!.parentElement!
            )
            const phrase = el.getAttribute("data-phrase")!
            // The phrase is whole when one line holds all of it.
            return {
              phrase,
              mode: el.getAttribute("data-mode")!,
              whole: lines.some((l) => l.includes(phrase)),
            }
          }
        )
      },
      [w] as const
    )
    for (const r of rows) {
      broke[r.phrase] ??= {}
      broke[r.phrase][r.mode] ??= new Set()
      if (!r.whole) broke[r.phrase][r.mode].add(w)
    }
  }
  expect(Object.keys(broke).length).toBe(4)
  for (const [phrase, modes] of Object.entries(broke)) {
    expect([...(modes.span ?? [])], `${phrase} with its span`).toEqual([])
    // Placed at the end of a line at 10 widths or more; without the span it breaks there.
    expect(
      modes.bare.size,
      `${phrase} without its span`
    ).toBeGreaterThanOrEqual(10)
  }
})

test("@webkit a 12-letter word moves whole, a mark moves with its word, a path breaks and the page does not scroll sideways", async ({
  page,
}) => {
  await open(page)
  for (const w of WIDTHS) {
    const r = await page.evaluate(
      async ([w]) => {
        const win = window as unknown as Win
        await win.__set(w, 14)
        const one = (c: string) =>
          document.querySelector(`#latin [data-case="${c}"]`)!
        const word = win.__lines(one("word"))
        const mark = win.__lines(one("mark"))
        const path = win.__lines(one("path"))
        return {
          word,
          mark,
          path: path.length,
          scroll: document.documentElement.scrollWidth - window.innerWidth,
        }
      },
      [w] as const
    )
    expect(
      r.word.some((l) => l.includes("Orchestrator")),
      `word @${w}`
    ).toBe(true)
    expect(
      r.mark.some((l) => l.includes("Tailscale。")),
      `mark @${w}`
    ).toBe(true)
    expect(r.path, `path @${w}`).toBeGreaterThan(1)
    expect(r.scroll, `scroll @${w}`).toBeLessThanOrEqual(0)
  }
})

test("@webkit the font lists and the face for Chinese marks", async ({
  page,
}) => {
  await open(page)
  const got = await page.evaluate(() => {
    const fam = (sel: string) =>
      getComputedStyle(document.querySelector(sel)!).fontFamily
    return {
      htmlLang: document.documentElement.lang,
      zhLine: fam("#zh-line"),
      zhBlock: fam("#zh-block p"),
      zhBlockLang: document.querySelector("#zh-block p")!.getAttribute("lang"),
      enBlock: fam("#en-block p"),
      enBlockLang: document.querySelector("#en-block p")!.getAttribute("lang"),
      faces: [...document.fonts].map((f) => f.family),
    }
  })
  expect(got.htmlLang).toBe("zh-Hans")
  // Engines write the list with other quotes: compare without them.
  for (const raw of [got.zhLine, got.zhBlock]) {
    const zh = raw.replace(/["']/g, "")
    expect(zh.startsWith("Plato Chinese marks")).toBe(true)
    expect(zh).toContain("PingFang SC")
    expect(zh).toContain("Microsoft YaHei")
    expect(zh.endsWith("sans-serif")).toBe(true)
    // Geist comes second, before the system faces.
    expect(zh.indexOf("Geist")).toBeLessThan(zh.indexOf("PingFang SC"))
  }
  expect(got.zhBlockLang).toBe("zh-Hans")
  expect(got.enBlockLang).toBe("en")
  expect(got.enBlock.replace(/["']/g, "")).not.toContain("Plato Chinese marks")
  expect(got.enBlock.replace(/["']/g, "")).not.toContain("PingFang")
  expect(got.faces.some((f) => f.includes("Plato Chinese marks"))).toBe(true)
  // The request log: Geist's file and no other font file.
  await page.waitForLoadState("networkidle")
  const urls = fontRequests.get(page)!
  expect(urls.length).toBeGreaterThan(0)
  for (const u of urls)
    expect(u).toMatch(/\/_next\/static\/media\/[^/]+\.woff2$/)
})

test("@webkit an English title with ’ and “…” is as wide in Chinese Plato as in English Plato", async ({
  page,
}) => {
  const measure = () =>
    page.evaluate(() => {
      const w = (sel: string) => {
        const r = document.createRange()
        r.selectNodeContents(document.querySelector(sel)!)
        return r.getBoundingClientRect().width
      }
      return {
        title: w("#en-title-in-page"),
        block: w("#en-block p"),
        plain: w("#en-title-plain"),
        zhMarks: w("#zh-marks"),
      }
    })
  setStored("en")
  await open(page)
  const en = await measure()
  setStored("zh")
  await open(page)
  const zh = await measure()
  // The English blocks keep Geist's marks in Chinese Plato.
  expect(zh.title).toBeCloseTo(en.title, 1)
  expect(zh.block).toBeCloseTo(en.block, 1)
  // Beside them, text with no `lang` of its own takes the page's, and where the
  // system has PingFang or YaHei its marks are drawn in that face (D40).
  const face = await page.evaluate(() =>
    Promise.all(
      [...document.fonts]
        .filter((f) => f.family.includes("Plato Chinese marks"))
        .map((f) =>
          f.load().then(
            () => true,
            () => false
          )
        )
    )
  )
  if (face.some(Boolean)) expect(zh.plain).not.toBeCloseTo(en.plain, 1)
  else
    test.info().annotations.push({
      type: "face",
      description:
        "no PingFang SC or Microsoft YaHei here: the marks fall back to Geist",
    })
})
