import { expect, test, type Page } from "@playwright/test"
import Database from "better-sqlite3"
import { join } from "node:path"

import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// The Chinese reaches every page and state (v2.1 SC-001, SC-002; decisions
// D34, D35), on the pages of v3. The scan visits each with Chinese saved and
// collects everything a learner or a screen reader gets: the visible text, the
// accessible names, the placeholder, the tab title. Every Latin word must be
// one of the names, or one the test itself put in.

test.use(locked)
test.setTimeout(180_000)

const server = chatServer()

/** Not translated: the brand, and each language's own name. */
const NAMES = ["Plato", "English"]

/** Every Latin word on the page that is neither a name nor owned, with where. */
async function foreign(page: Page, owned: string[] = []): Promise<string[]> {
  const allowed = [...NAMES, ...owned]
  return page.evaluate((allowed) => {
    const ok = new Set(allowed.map((w) => w.toLowerCase()))
    const found: string[] = []
    const check = (where: string, text: string | null) => {
      for (const w of (text ?? "").match(/[A-Za-z][A-Za-z’']*/g) ?? [])
        if (!ok.has(w.toLowerCase())) found.push(`${where}: ${w}`)
    }
    check("title", document.title)
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT
    )
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!
      // Code is the command the learner copies; a script or style is not text.
      if (el.closest("pre, code, script, style, noscript")) continue
      const css = getComputedStyle(el)
      if (css.display === "none" || css.visibility === "hidden") continue
      check(`text ${el.tagName.toLowerCase()}`, n.textContent)
    }
    for (const a of ["aria-label", "title", "placeholder", "alt"])
      for (const el of document.querySelectorAll(`[${a}]`)) {
        // The toast region's name is B14's line, and the library appends the
        // name of its shortcut (alt+T), which is the one exception.
        if (el.matches("section[aria-label$=' alt+T']")) {
          check(
            `${a} of the toasts`,
            el.getAttribute(a)!.replace(/ alt\+T$/, "")
          )
          continue
        }
        check(`${a} of ${el.tagName.toLowerCase()}`, el.getAttribute(a))
      }
    return found
  }, allowed)
}

async function world(page: Page) {
  server.world.script([
    {
      steps: [
        { tool: "write_page", args: { type: "question", text: "然后呢？" } },
      ],
    },
    { steps: [{ exit: 1 }] },
  ])
  const { url } = await server.start()
  await page.context().setExtraHTTPHeaders(AUTH)
  const say = async (subject: string) => {
    const id = await newChat(url, subject)
    await post(`${url}/api/chat/${id}/say`, {
      id: `${subject}-message`,
      text: "你好",
    })
    return id
  }
  const answered = await say("words-subject-1")
  await expect.poll(() => server.world.starts().length).toBe(1)
  const failed = await say("words-subject-2")
  await expect.poll(() => server.world.starts().length).toBe(2)
  const language = (value: "en" | "zh") => {
    const db = new Database(join(server.world.dataDir, "plato.db"))
    db.pragma("busy_timeout = 5000")
    db.prepare("UPDATE settings SET language = ?").run(value)
    db.close()
  }
  return { url, answered, failed, language }
}

test("Chinese reaches every page and state", async ({ page }) => {
  const w = await world(page)
  w.language("zh")
  const paths = [
    "/",
    "/settings",
    `/chat/${w.answered}`,
    `/chat/${w.failed}`,
    "/nowhere",
    "/chat/no-such-chat",
  ]
  for (const path of paths) {
    await page.goto(`${w.url}${path}`)
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans")
    await expect(page.getByRole("heading").first()).toBeAttached()
    await page.waitForTimeout(500)
    expect(await foreign(page), path).toEqual([])
  }
  await page.goto(`${w.url}/chat/${w.answered}`)
  await page.locator("button[aria-haspopup=menu]").first().click()
  await expect(page.getByRole("menu")).toBeVisible()
  expect(await foreign(page), "the menu").toEqual([])
  await page.getByRole("menuitem").last().click()
  await expect(page.getByRole("alertdialog")).toBeVisible()
  expect(await foreign(page), "the delete question").toEqual([])

  // The unlock page with no passcode, and a wrong one.
  await page.context().setExtraHTTPHeaders({})
  await page.context().clearCookies()
  await page.goto(`${w.url}/unlock`)
  expect(await foreign(page), "unlock").toEqual([])
  await page.locator("#passcode").fill("not the passcode, no")
  await page.getByRole("button").click()
  await expect(page.locator("#passcode-error")).toBeVisible()
  expect(await foreign(page), "unlock, wrong").toEqual([])
})

test("the same scan finds the English pages with English saved, and a stray word in Chinese", async ({
  page,
}) => {
  const w = await world(page)
  w.language("en")
  await page.goto(`${w.url}/`)
  // Positive control: English has many words that are not owned.
  expect((await foreign(page)).length).toBeGreaterThan(5)
  w.language("zh")
  await page.goto(`${w.url}/`)
  expect(await foreign(page)).toEqual([])
  // Mutation: one English word put into a page turns the scan red, and names it.
  await page.evaluate(() => {
    const p = document.createElement("p")
    p.textContent = "Continue"
    document.querySelector("main, body")!.append(p)
  })
  expect(await foreign(page)).toEqual(["text p: Continue"])
  await page.evaluate(() => {
    document.body.setAttribute("aria-label", "Stray label")
  })
  expect(await foreign(page)).toEqual([
    "text p: Continue",
    "aria-label of body: Stray",
    "aria-label of body: label",
  ])
})

test("the language and the words come from the server, with no script run", async ({
  page,
}) => {
  const w = await world(page)
  w.language("zh")
  for (const path of ["/", "/settings", `/chat/${w.answered}`]) {
    const r = await page.context().request.get(`${w.url}${path}`)
    const html = await r.text()
    expect(html, path).toMatch(/<html[^>]*lang="zh-Hans"/)
    expect(html, path).toMatch(/[一-鿿]/)
    expect(html, path).not.toMatch(/Skip to content|New subject/)
  }
  for (const path of ["/chat/no-such-chat", "/nowhere"]) {
    const none = await page.context().request.get(`${w.url}${path}`)
    expect(none.status(), path).toBe(404)
    expect(await none.text(), path).toContain("未找到页面")
  }
  w.language("en")
  const back = await page.context().request.get(`${w.url}/`)
  expect(await back.text()).toMatch(/<html[^>]*lang="en"/)
})

test("the tab title of each page, and the names a screen reader says", async ({
  page,
}) => {
  const w = await world(page)
  w.language("zh")
  for (const [path, title] of [
    ["/", "Plato"],
    ["/settings", "设置 · Plato"],
    ["/nowhere", "未找到页面 · Plato"],
  ]) {
    await page.goto(`${w.url}${path}`)
    await expect(page, path).toHaveTitle(title)
  }
  await page.goto(`${w.url}/chat/${w.answered}`)
  const tree = await page.locator("body").ariaSnapshot()
  for (const name of ["返回课程列表", "课程操作", "你的消息", "发送"])
    expect(tree, name).toContain(`"${name}"`)
  await page.goto(`${w.url}/`)
  const subjects = await page.locator("body").ariaSnapshot()
  for (const name of ["主导航", "设置", "新建课程"])
    expect(subjects, name).toContain(`"${name}"`)
})
