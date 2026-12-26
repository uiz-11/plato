import { expect, test, type Page } from "@playwright/test"
import Database from "better-sqlite3"
import { join } from "node:path"

import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// Every row of buttons and every line under a message is one line in Chinese,
// does not overflow, and is as high and as padded as the same row in English,
// at 390 and at 320 px. Each scene is a state of a real page, drawn in both
// languages and compared element by element. The checks are in `problems`,
// which a line of 30 characters that the test puts in itself must fail.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })
test.setTimeout(600_000)

const server = chatServer()
const WIDTHS = [390, 320]

interface Item {
  /** Where it is, tag and the first words (English and Chinese differ). */
  what: string
  tag: string
  h: number
  right: number
  left: number
  lines: number
  over: boolean
  pad: string
  /** Counts lines by what is drawn; the box's own text has none. */
  counted: boolean
}

type Drawn = Awaited<ReturnType<typeof measureNow>>

/** Every button, link, field and the line under the box that is drawn now. */
async function measure(page: Page): Promise<Drawn> {
  // A dialog zooms in from 95 % while it opens, and a box drawn then is 5 % smaller.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // The writing dots never finish.
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null))
    )
  )
  return measureNow(page)
}

function measureNow(
  page: Page
): Promise<{ items: Item[]; skipped: string[]; page: number }> {
  return page.evaluate(() => {
    const SEL = [
      "button",
      "a[href]",
      "[role=button]",
      "[role=tab]",
      "[role=menuitem]",
      "select",
      "input:not([type=hidden])",
      "textarea",
      "[data-slot=chat-error]",
      "[data-slot=chat-offline]",
    ].join(",")
    // How far the drawn text reaches past the element's own box (a link's
    // tap area is a pseudo-element that sticks out, so scrollWidth is no use).
    const reach = (el: Element) => {
      const box = el.getBoundingClientRect()
      let most = 0
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        // Text only for a screen reader is a box of 1 px.
        const own = n.parentElement!.getBoundingClientRect()
        if (own.width <= 1.5 || own.height <= 1.5) continue
        const r = document.createRange()
        r.selectNodeContents(n)
        for (const b of r.getClientRects())
          if (b.width > 0)
            most = Math.max(most, b.right - box.right, box.left - b.left)
      }
      return most
    }
    const tops = (el: Element) => {
      const set = new Set<number>()
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = n as Text
        if (!t.data.trim()) continue
        const own = t.parentElement!.getBoundingClientRect()
        if (own.width <= 1.5 || own.height <= 1.5) continue
        const r = document.createRange()
        r.selectNodeContents(t)
        for (const b of r.getClientRects())
          if (b.width > 0) set.add(Math.round(b.top / 4))
      }
      return set.size
    }
    const items = []
    const skipped: string[] = []
    for (const el of document.querySelectorAll(SEL)) {
      const b = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (b.width === 0 || b.height === 0 || style.visibility === "hidden")
        continue
      // A link inside a sentence wraps with the sentence, in English too: it
      // is left out only when its block holds words besides links. A link that
      // is all of its list item (the navigation) is a row.
      if (el.tagName === "A") {
        const block = el.closest("p, li")
        if (block) {
          const copy = block.cloneNode(true) as Element
          copy.querySelectorAll("a, button").forEach((x) => x.remove())
          if ((copy.textContent ?? "").trim()) {
            skipped.push(
              `a:${(el.textContent ?? "").trim().slice(0, 12)} (in a sentence)`
            )
            continue
          }
        }
      }
      // The skip link waits off the window until it is focused.
      if (el.tagName === "A" && el.getAttribute("href")!.startsWith("#")) {
        skipped.push(
          `a:${(el.textContent ?? "").trim().slice(0, 12)} (off the window until focused)`
        )
        continue
      }
      const field = ["TEXTAREA", "INPUT", "SELECT"].includes(el.tagName)
      items.push({
        what: `${el.tagName.toLowerCase()}:${(el.textContent ?? "").trim().slice(0, 12)}`,
        // A subject's row is a link of several lines by design.
        tag: el.getAttribute("href")?.startsWith("/chat/") ? "row" : el.tagName,
        h: Math.round(b.height * 10) / 10,
        right: Math.round(b.right * 10) / 10,
        left: Math.round(b.left * 10) / 10,
        lines: field ? 1 : tops(el),
        over: reach(el) > 1,
        pad: [
          style.paddingTop,
          style.paddingRight,
          style.paddingBottom,
          style.paddingLeft,
        ].join(" "),
        counted: !field,
      })
    }
    return {
      items,
      skipped,
      page:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    }
  })
}

/** What is wrong with the Chinese drawing of a scene against its English one. */
export function problems(width: number, en: Drawn, zh: Drawn): string[] {
  const out: string[] = []
  if (zh.page > 0) out.push(`the page is ${zh.page} px wider than the window`)
  if (en.items.length !== zh.items.length)
    out.push(
      `${en.items.length} rows in English (${en.items.map((i) => i.what).join(" | ")}), ${zh.items.length} in Chinese (${zh.items.map((i) => i.what).join(" | ")})`
    )
  zh.items.forEach((z, i) => {
    const e = en.items[i]
    if (!e) return
    const at = `${z.what} (${e.what})`
    if (z.counted && z.lines > (z.tag === "row" ? e.lines : 1))
      out.push(`${at}: ${z.lines} lines, English ${e.lines}`)
    if (z.over) out.push(`${at}: overflows its own box`)
    if (z.right > width + 0.5 || z.left < -0.5)
      out.push(`${at}: leaves the window (${z.left}..${z.right})`)
    if (Math.abs(z.h - e.h) > 0.5)
      out.push(`${at}: ${z.h} px high, English ${e.h}`)
    if (z.pad !== e.pad) out.push(`${at}: padding ${z.pad}, English ${e.pad}`)
  })
  return out
}

interface Scene {
  name: string
  open: (page: Page) => Promise<void>
}

/** A server with one chat that was answered and one whose answer failed. */
async function world() {
  server.world.script([
    {
      steps: [{ tool: "write_page", args: { type: "text", text: "Proxies." } }],
    },
    { steps: [{ exit: 1 }] },
    { steps: [{ hang: true }] },
  ])
  const { url } = await server.start()
  const say = async (subject: string) => {
    const id = await newChat(url, subject)
    await post(`${url}/api/chat/${id}/say`, {
      id: `${subject}-message`,
      text: "hello",
    })
    return id
  }
  const answered = await say("rows-subject-1")
  await expect.poll(() => server.world.starts().length).toBe(1)
  const failed = await say("rows-subject-2")
  await expect.poll(() => server.world.starts().length).toBe(2)
  const writing = await say("rows-subject-3")
  await expect.poll(() => server.world.starts().length).toBe(3)
  const set = (language: string) => {
    const db = new Database(join(server.world.dataDir, "plato.db"))
    db.pragma("busy_timeout = 5000")
    db.prepare("UPDATE settings SET language = ?").run(language)
    db.close()
  }
  return { url, answered, failed, writing, set }
}

const box = (page: Page) => page.locator("[data-slot=chat-box] textarea")

const scenes = (w: Awaited<ReturnType<typeof world>>): Scene[] => {
  const at = (path: string) => async (page: Page) => {
    await page.goto(`${w.url}${path}`)
    await page.waitForLoadState("load")
    await page.waitForTimeout(500)
  }
  const chat = (id: string) => at(`/chat/${id}`)
  const menu = async (page: Page) => {
    await chat(w.answered)(page)
    await page.locator("button[aria-haspopup=menu]").first().click()
    await expect(page.getByRole("menu")).toBeVisible()
  }
  return [
    { name: "subjects", open: at("/") },
    { name: "settings", open: at("/settings") },
    { name: "not found", open: at("/nothing-here") },
    { name: "chat: empty box", open: chat(w.answered) },
    {
      name: "chat: a text in the box",
      open: async (page) => {
        await chat(w.answered)(page)
        await box(page).fill("hello")
      },
    },
    { name: "chat: the teacher writing", open: chat(w.writing) },
    {
      name: "chat: the failure line",
      open: async (page) => {
        await chat(w.failed)(page)
        await expect(page.locator("[data-slot=chat-error]")).toBeVisible()
      },
    },
    {
      name: "chat: Plato cannot be reached",
      open: async (page) => {
        await page.route("**/api/chat/*/events**", (r) =>
          r.fulfill({ status: 502, body: "bad gateway" })
        )
        await chat(w.answered)(page)
        await page.waitForTimeout(6_000)
      },
    },
    { name: "chat: the menu", open: menu },
    {
      name: "chat: the delete question",
      open: async (page) => {
        await menu(page)
        await page.getByRole("menuitem").last().click()
        await expect(page.getByRole("alertdialog")).toBeVisible()
      },
    },
  ]
}

/** One scene drawn in both languages at one width. */
async function drawn(
  page: Page,
  set: (language: string) => void,
  scene: Scene,
  width: number
) {
  const both: Record<string, Drawn> = {}
  for (const language of ["en", "zh"]) {
    await page.goto("about:blank")
    await page.unrouteAll()
    set(language)
    await page.setViewportSize({ width, height: 800 })
    await scene.open(page)
    both[language] = await measure(page)
  }
  return both
}

test("every row in Chinese is one line, inside, as high and as padded as in English, at 390 and 320 px @webkit", async ({
  page,
}) => {
  const w = await world()
  const bad: string[] = []
  let rows = 0
  for (const scene of scenes(w))
    for (const width of WIDTHS) {
      const { en, zh } = await drawn(page, w.set, scene, width)
      expect(zh.items.length, scene.name).toBeGreaterThan(0)
      rows += zh.items.length
      for (const p of problems(width, en, zh))
        bad.push(`${scene.name} @${width}: ${p}`)
    }
  console.log(`rows measured: ${rows}`)
  expect(rows).toBeGreaterThan(60)
  expect(bad).toEqual([])
})

// A line of 30 characters put into a row, by the test itself, must be found.
test("a row that holds 30 Chinese characters, or loses its padding, is found", async ({
  page,
}) => {
  const w = await world()
  const all = scenes(w)
  const scene = all.find((s) => s.name === "chat: the failure line")!
  const { en, zh } = await drawn(page, w.set, scene, 320)
  expect(problems(320, en, zh)).toEqual([])
  await page.locator("[data-slot=chat-error]").evaluate((el) => {
    el.prepend("字".repeat(30))
  })
  expect(problems(320, en, await measure(page)).join("\n")).toMatch(
    /lines|overflows|leaves the window|px high/
  )
  await scene.open(page)
  await page
    .locator("[data-slot=chat-box] button")
    .first()
    .evaluate((el) => {
      ;(el as HTMLElement).style.padding = "3px"
    })
  expect(problems(320, en, await measure(page)).join("\n")).toMatch(/padding/)
})
