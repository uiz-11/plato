import { expect, test, type Page } from "@playwright/test"

import { png } from "../test/pictures"
import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.1 T007: the page's side of the phone app's swipe back, with the app's
// event and its flag made by the test.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const arrow = (page: Page) => page.locator("[data-slot=back-arrow]")
const actions = (page: Page) =>
  page.getByRole("button", { name: "Subject Actions" })
const menu = (page: Page) => page.getByRole("menu")
const question = (page: Page) => page.getByRole("alertdialog")
const large = (page: Page) => page.locator("[data-slot=chat-picture-large]")

const swipe = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("plato-swipe-back")))

/** Waits until this document has the app's listener. */
const listening = (page: Page) =>
  expect(page.locator("html")).toHaveAttribute("data-swipe-heard")

async function open(page: Page, { app = true } = {}) {
  if (app)
    await page.addInitScript(() => {
      window.platoApp = { voice: true }
      // The listener is added after hydration: a swipe sent before is lost.
      const add = window.addEventListener.bind(window)
      window.addEventListener = (...args: Parameters<typeof add>) => {
        add(...args)
        if ((args[0] as string) === "plato-swipe-back")
          document.documentElement.dataset.swipeHeard = ""
      }
    })
  const { url } = await server.start()
  const id = await newChat(url, "voice-subject-1")
  await page.goto(`${url}/chat/${id}`)
  await expect(actions(page)).toBeVisible()
  if (app) await listening(page)
  return { url, chat: `${url}/chat/${id}` }
}

/** A swipe that goes back to Subjects. */
async function goesBack(page: Page, url: string) {
  // What was closed may still be in the page for a moment, and holds the arrow.
  await expect(
    page.locator("[role=menu],[role=dialog],[role=alertdialog]")
  ).toHaveCount(0)
  await swipe(page)
  await expect(page).toHaveURL(`${url}/`)
}

/** A swipe, and the chat still shows a second later. */
async function stays(page: Page, chat: string) {
  await swipe(page)
  await page.waitForTimeout(1000)
  expect(page.url()).toBe(chat)
}

test("a swipe presses the arrow back, and does nothing on Subjects @webkit", async ({
  page,
}) => {
  const { url } = await open(page)
  await swipe(page)
  await expect(page).toHaveURL(`${url}/`)
  await expect(page.locator("[data-slot=wordmark]:visible")).toBeVisible()
  await swipe(page)
  await page.waitForTimeout(1000)
  expect(page.url()).toBe(`${url}/`)
})

test("a swipe leaves the page that is not found @webkit", async ({ page }) => {
  const { url } = await open(page)
  await page.goto(`${url}/nothing-here`)
  await expect(arrow(page)).toBeVisible()
  await listening(page)
  await swipe(page)
  await expect(page).toHaveURL(`${url}/`)
})

test("a browser does not listen @webkit", async ({ page }) => {
  const { chat } = await open(page, { app: false })
  // A menu that opens shows that the page is hydrated.
  await actions(page).click()
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu(page)).toBeHidden()
  await stays(page, chat)
})

test("the menu keeps the arrow, and stays open @webkit", async ({ page }) => {
  const { url, chat } = await open(page)
  await actions(page).click()
  await expect(menu(page)).toBeVisible()
  await stays(page, chat)
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu(page)).toBeHidden()
  await goesBack(page, url)
})

test("the question before deleting keeps the arrow @webkit", async ({
  page,
}) => {
  const { url, chat } = await open(page)
  await actions(page).click()
  await page.getByRole("menuitem").click()
  await expect(question(page)).toBeVisible()
  await stays(page, chat)
  await expect(question(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(question(page)).toBeHidden()
  await goesBack(page, url)
})

test("a picture shown large keeps the arrow @webkit", async ({ page }) => {
  const { url, chat } = await open(page)
  await page.locator("[data-slot=chat-files]").setInputFiles({
    name: "a.png",
    mimeType: "image/png",
    buffer: png(40, 30),
  })
  await page.getByRole("button", { name: "Send" }).click()
  await page.locator("[data-slot=chat-picture]").click()
  await expect(large(page)).toBeVisible()
  await stays(page, chat)
  await expect(large(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(large(page)).toBeHidden()
  await goesBack(page, url)
})

for (const [what, role] of [
  ["a dialog", "dialog"],
  ["something that is no dialog", ""],
] as const)
  test(`${what} keeps the arrow`, async ({ page }) => {
    const { url, chat } = await open(page)
    await page.evaluate((role) => {
      const cover = document.createElement("div")
      cover.id = "cover"
      if (role) cover.setAttribute("role", role)
      // A dialog counts wherever it is; anything else only over the arrow.
      cover.style.cssText = role
        ? "position:fixed;right:0;bottom:0;width:9px;height:9px"
        : "position:fixed;left:0;top:0;width:60px;height:60px;z-index:99"
      document.body.append(cover)
    }, role)
    await stays(page, chat)
    await page.evaluate(() => document.getElementById("cover")!.remove())
    await goesBack(page, url)
  })

test.describe("a finger", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  test.skip(({ browserName }) => browserName !== "chromium", "CDP touches")

  /** What reaches the document, past the window's capture. */
  async function listen(page: Page) {
    await page.evaluate(() => {
      const moves: Event[] = []
      for (const type of ["touchmove", "pointermove"])
        document.addEventListener(type, (event) => moves.push(event), true)
      Object.assign(window, { moves })
    })
  }
  const heard = (page: Page) =>
    page.evaluate(() => {
      const { moves } = window as unknown as { moves: Event[] }
      return moves.splice(0).map((event) => event.type)
    })

  async function drag(page: Page, x: number, end: "touchEnd" | "touchCancel") {
    const cdp = await page.context().newCDPSession(page)
    const at = (type: string, points: { x: number; y: number }[]) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: points,
      })
    await at("touchStart", [{ x, y: 600 }])
    for (let i = 1; i <= 6; i++)
      await at("touchMove", [{ x: x + i * 20, y: 600 }])
    await at(end, [])
  }

  for (const [from, held] of [
    [10, true],
    [16, true],
    [17, false],
  ] as const)
    test(`from ${from} pt with the menu open`, async ({ page }) => {
      await open(page)
      await actions(page).click()
      await expect(menu(page)).toBeVisible()
      await listen(page)
      await drag(page, from, "touchEnd")
      if (held) {
        expect(await heard(page)).toEqual([])
        await expect(menu(page)).toBeVisible()
      } else {
        expect(await heard(page)).toContain("touchmove")
        await expect(menu(page)).toBeHidden()
      }
    })

  test("from the edge with nothing over the arrow", async ({ page }) => {
    await open(page)
    await listen(page)
    await drag(page, 10, "touchEnd")
    expect(await heard(page)).toContain("touchmove")
  })

  test("is let go when the touch is cancelled", async ({ page }) => {
    await open(page)
    await actions(page).click()
    await expect(menu(page)).toBeVisible()
    await listen(page)
    await drag(page, 10, "touchCancel")
    expect(await heard(page)).toEqual([])
    await drag(page, 40, "touchEnd")
    expect(await heard(page)).toContain("touchmove")
    await expect(menu(page)).toBeHidden()
  })

  test("has nothing prevented", async ({ page }) => {
    await page.addInitScript(() => {
      const seen: Event[] = []
      for (const type of ["touchstart", "touchmove", "touchend", "pointermove"])
        window.addEventListener(type, (event) => seen.push(event), true)
      Object.assign(window, { seen })
    })
    await open(page)
    await actions(page).click()
    await expect(menu(page)).toBeVisible()
    await listen(page)
    await drag(page, 10, "touchEnd")
    // The moves were held back, or nothing here says anything.
    expect(await heard(page)).toEqual([])
    const prevented = await page.evaluate(() =>
      (window as unknown as { seen: Event[] }).seen.map(
        (event) => event.defaultPrevented
      )
    )
    expect(prevented.length).toBeGreaterThan(0)
    expect(prevented).not.toContain(true)
  })
})
