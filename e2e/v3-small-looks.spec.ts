import Database from "better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"
import { seed, startPlato } from "./v3-subjects-server"

// Small things of the look, each measured on the built server's own pages.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const NOW = Date.parse("2026-12-24T15:00:00Z")

test.describe("with messages that are there", () => {
  let plato: Awaited<ReturnType<typeof startPlato>>
  test.beforeEach(async () => {
    plato = await startPlato()
  })
  test.afterEach(() => plato.close())

  const speak = (language: "zh" | "en") => {
    const db = new Database(plato.db)
    db.pragma("busy_timeout = 5000")
    db.prepare("UPDATE settings SET language = ?").run(language)
    db.close()
  }

  const SAID =
    "从新月往后，亮的部分每天都多一点。你说说看，两周以后它是什么样子呢"
  const TEXT = [
    // One character more each time, so some paragraph ends badly at any width.
    ...Array.from({ length: 30 }, (_, i) => `${SAID}${SAID.slice(i)}上？`),
    // The last two are not in one node: one of them is bold.
    ...[
      "上，这叫做**满月**吗？",
      "上，这叫做**满月**。",
      "上，这叫满**月**",
    ].flatMap((end) =>
      Array.from({ length: 30 }, (_, i) => `${SAID}${SAID.slice(i)}${end}`)
    ),
    "1. 日食只在新月那天才有，因为月亮要走到太阳和地球的中间\n2. 月食只在满月那天才有，**地球的影子这时候正好落在月亮上**",
    "| 名字 | 什么时候 |\n| --- | --- |\n| 月亮最亮的一天 | 在满月，从新月算起大约两周，整个晚上都能看得到它 |",
  ].join("\n\n")

  /** Of the lines of each paragraph, item and cell: how many end in one character alone. */
  const alone = (page: Page) =>
    page.evaluate(() => {
      let n = 0
      for (const el of document.querySelectorAll(
        ".plato-prose :is(p, li, td, th)"
      )) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const lines: { bottom: number; text: string }[] = []
        for (let t = walker.nextNode(); t; t = walker.nextNode())
          for (let i = 0; i < t.textContent!.length; i++) {
            const r = document.createRange()
            r.setStart(t, i)
            r.setEnd(t, i + 1)
            const { width, bottom } = r.getBoundingClientRect()
            if (!width) continue
            const last = lines.at(-1)
            if (last && Math.abs(last.bottom - bottom) < 8)
              last.text += t.textContent![i]
            else lines.push({ bottom, text: t.textContent![i] })
          }
        const end = lines.at(-1)?.text.replace(/[\p{P}\s]/gu, "")
        if (lines.length > 1 && end?.length === 1) n++
      }
      return n
    })

  test("no paragraph, item or cell ends with one Chinese character alone @webkit", async ({
    page,
  }) => {
    speak("zh")
    seed(plato.db, "moon", "月亮", NOW, [
      { who: "tutor", words: TEXT, at: NOW },
    ])
    await page.goto(`${plato.url}/chat/chat-moon`)
    await expect(page.locator(".plato-table")).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const sweep = async () => {
      const found: number[] = []
      for (let width = 300; width <= 430; width += 5) {
        await page.setViewportSize({ width, height: 800 })
        found.push(await alone(page))
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth
          ),
          `${width}`
        ).toBeLessThanOrEqual(0)
      }
      return found
    }
    expect(Math.max(...(await sweep()))).toBe(0)
    // Without the rule the same page has some at every width: the count works.
    await page.addStyleTag({
      content: ".plato-prose .whitespace-nowrap { white-space: normal }",
    })
    expect(Math.min(...(await sweep()))).toBeGreaterThan(0)
  })

  test("code on two lines has round corners at both ends of each @webkit", async ({
    page,
  }) => {
    seed(plato.db, "moon", "The Moon", NOW, [
      {
        who: "tutor",
        words:
          "Type `moon --from 2026-12-01 --to 2026-12-31 --show every-phase --time local` here.",
        at: NOW,
      },
    ])
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto(`${plato.url}/chat/chat-moon`)
    const code = page.locator(".plato-prose p > code")
    expect(
      await code.evaluate((e) => {
        const s = getComputedStyle(e)
        return {
          lines: e.getClientRects().length,
          ends:
            s.getPropertyValue("box-decoration-break") ||
            s.getPropertyValue("-webkit-box-decoration-break"),
        }
      })
    ).toEqual({ lines: 2, ends: "clone" })
  })

  for (const width of [1280, 390])
    test(`the arrow of the language box has the text's room, at ${width} px @webkit`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`${plato.url}/settings`)
      const select = page.getByLabel("Language")
      await expect(select).toHaveCSS("appearance", "none")
      const look = await select.evaluate((e) => {
        const box = e.getBoundingClientRect()
        const arrow = e.parentElement!.querySelector("svg")!
        const a = arrow.getBoundingClientRect()
        const [x, y] = [a.left + a.width / 2, a.top + a.height / 2]
        return {
          right: box.right - a.right,
          middle: Math.abs(y - (box.top + box.height / 2)) < 1,
          left: parseFloat(getComputedStyle(e).paddingLeft),
          // A press on the arrow is a press on the box.
          pressed: document.elementFromPoint(x, y) === e,
        }
      })
      expect(look).toEqual({ right: 12, middle: true, left: 12, pressed: true })
    })

  test("New subject is in line with Subjects in the sidebar", async ({
    page,
  }) => {
    for (const [language, links, add] of [
      ["en", "Subjects", "New subject"],
      ["zh", "课程", "新建课程"],
    ] as const) {
      speak(language)
      await page.goto(`${plato.url}/`)
      const look = (role: "link" | "button", name: string) =>
        page
          .locator("[data-slot=sidebar]")
          .getByRole(role, { name, exact: true })
          .evaluate((e) => {
            const icon = e.querySelector("svg")!.getBoundingClientRect()
            const words = document.createRange()
            words.selectNodeContents(e.lastChild!)
            return {
              icon: [icon.left, icon.width],
              words: words.getBoundingClientRect().left,
              size: getComputedStyle(e).fontSize,
              height: e.getBoundingClientRect().height,
            }
          })
      expect(await look("button", add)).toEqual(await look("link", links))
    }
  })

  for (const width of [1280, 390, 320])
    test(`the question before deleting keeps its second sentence whole, at ${width} px @webkit`, async ({
      page,
    }) => {
      speak("zh")
      seed(plato.db, "moon", "月亮", NOW)
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`${plato.url}/chat/chat-moon`)
      await page.getByRole("button", { name: "课程操作" }).click()
      await page.getByRole("menuitem").click()
      const text = page.locator("[data-slot=alert-dialog-description]")
      await expect(text).toContainText("老师的记忆不受影响。")
      const lines = await text.evaluate((e) => {
        const second = document.createRange()
        second.selectNodeContents(e.lastElementChild!)
        const tops = [...second.getClientRects()].map((r) => Math.round(r.top))
        return new Set(tops).size
      })
      expect(lines).toBe(1)
      expect(await text.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    })
})

test.describe("while the teacher writes", () => {
  const server = chatServer()

  test("what is written does not move when more comes", async ({ page }) => {
    const texts = [
      "先看一件小事：月亮自己会不会发光？这要看太阳照到它的哪一边。",
      "| 名字 | 什么时候 |\n| --- | --- |\n| `full` | 满月，从新月算起大约两周，整晚都能看到 |",
      "```\nnew, half, full\nhalf, new\n```",
      ...Array.from(
        { length: 6 },
        (_, i) =>
          `第 ${i + 1} 点：月亮绕着地球转，亮的那一半，我们有时看到得多，有时看到得少。`
      ),
    ]
    server.world.script([
      {
        steps: texts.flatMap((text) => [
          { tool: "write_page", args: { type: "text", text } },
          { wait: 150 },
        ]),
      },
    ])
    const { url } = await server.start()
    const id = await newChat(url, "still-subject")
    await page.setViewportSize({ width: 390, height: 600 })
    await page.goto(`${url}/chat/${id}`)
    await page.evaluate(() => document.fonts.ready)

    // Each frame: where every message is in the chat, not on the screen, since
    // the chat scrolls. A place that differs from the first one is kept.
    await page.evaluate(() => {
      const w = window as never as {
        seen: Map<string, string>
        moved: string[]
      }
      w.seen = new Map()
      w.moved = []
      const look = () => {
        const all = [...document.querySelectorAll("[data-entry]")]
        const top = all[0]?.getBoundingClientRect().top
        for (const e of all) {
          const r = e.getBoundingClientRect()
          const place = `${Math.round(r.top - top)} ${Math.round(r.height)}`
          const key = `${e.getAttribute("data-entry")}: ${e.textContent!.replace(/\d\d:\d\d/, "").slice(0, 60)}`
          const first = w.seen.get(key)
          if (first === undefined) w.seen.set(key, place)
          else if (first !== place)
            w.moved.push(`${key}: ${first}, then ${place}`)
        }
        requestAnimationFrame(look)
      }
      look()
    })
    await page.getByRole("textbox", { name: "Your message" }).fill("为什么？")
    await page.getByRole("button", { name: "Send" }).click()
    await expect(page.locator("[data-entry=text]")).toHaveCount(texts.length)
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
    const { seen, moved } = await page.evaluate(() => {
      const w = window as never as {
        seen: Map<string, string>
        moved: string[]
      }
      return { seen: w.seen.size, moved: w.moved }
    })
    expect(seen).toBeGreaterThanOrEqual(texts.length)
    expect(moved).toEqual([])
  })
})
