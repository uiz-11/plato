import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3 T004, second part: the box in one row and in two (wireframes A).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const shell = (page: Page) => page.locator("[data-slot=chat-box]")
const height = async (page: Page) => (await shell(page).boundingBox())!.height

/** Where the text ends and the button begins, from the box's top. */
const rows = (page: Page) =>
  shell(page).evaluate((b) => {
    const text = b.querySelector("textarea")!.getBoundingClientRect()
    const button = b.querySelector("button")!.getBoundingClientRect()
    return button.top >= text.bottom - 5 ? 2 : 1
  })

async function open(page: Page) {
  server.world.script([{ steps: [{ words: "Fine." }] }])
  const { url } = await server.start()
  await page.goto(`${url}/chat/${await newChat(url, "page-subject-1")}`)
  await expect(box(page)).toBeVisible()
}

test("on a computer: two rows once the text does not fit, until it is empty @webkit", async ({
  page,
}) => {
  await open(page)
  expect(await height(page)).toBe(48)
  await box(page).focus()
  await box(page).pressSequentially("short")
  expect([await height(page), await rows(page)]).toEqual([48, 1])

  await box(page).fill("a long line of words ".repeat(5))
  // Two lines of text: 24 more than the 76 of one.
  expect([await height(page), await rows(page)]).toEqual([100, 2])
  await expect(box(page)).toBeFocused()
  // Deleting part does not change it back.
  await box(page).fill("short")
  expect([await height(page), await rows(page)]).toEqual([76, 2])
  await box(page).fill("")
  expect([await height(page), await rows(page)]).toEqual([48, 1])

  // A line break, then 24 a line, up to five.
  await box(page).fill("one\ntwo")
  expect([await height(page), await rows(page)]).toEqual([100, 2])
  await box(page).fill("1\n2\n3\n4\n5")
  expect(await height(page)).toBe(172)
  await box(page).fill("1\n2\n3\n4\n5\n6\n7")
  expect(await height(page)).toBe(172)
})

test("a window made narrower breaks the line, and the box follows", async ({
  page,
}) => {
  await open(page)
  await box(page).fill("some words that fit a wide window in one row")
  expect(await height(page)).toBe(48)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => height(page)).toBeGreaterThanOrEqual(76)
})

/**
 * A chat opened with the page's scripts held, so that the box can be typed in
 * before the page has taken over.
 */
async function openNotTakenOver(page: Page, saved?: string) {
  server.world.script([{ steps: [{ words: "Fine." }] }])
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  const key = `plato.v2.draft.${id}`
  if (saved) {
    await page.goto(url)
    await page.waitForLoadState("networkidle")
    await page.evaluate((a) => localStorage.setItem(a[0], a[1]), [key, saved])
  }
  let release!: () => void
  const gate = new Promise<void>((done) => (release = done))
  await page.route("**/_next/**/*.js*", async (route) => {
    await gate
    await route.continue().catch(() => {})
  })
  await page.goto(`${url}/chat/${id}`, { waitUntil: "commit" })
  await expect(box(page)).toBeVisible()
  const kept = () => page.evaluate((k) => localStorage.getItem(k), key)
  return { release, kept }
}

const send = (page: Page) => page.getByRole("button", { name: "Send" })

for (const saved of [undefined, "an older draft"])
  test(`text typed before the page has taken over can be sent${saved ? ", in place of the saved draft" : ""} @webkit`, async ({
    page,
  }) => {
    const { release, kept } = await openNotTakenOver(page, saved)
    await box(page).fill("typed early")
    release()
    await expect(send(page)).toBeEnabled()
    await expect(box(page)).toHaveValue("typed early")
    expect(await kept()).toBe("typed early")
    await send(page).click()
    await expect(page.locator("[data-entry=learner]")).toContainText(
      "typed early"
    )
  })

test("an empty box does not clear the saved draft as the page takes over @webkit", async ({
  page,
}) => {
  const { release, kept } = await openNotTakenOver(page, "an older draft")
  await expect(box(page)).toHaveValue("")
  release()
  await expect(box(page)).toHaveValue("an older draft")
  await expect(send(page)).toBeEnabled()
  expect(await kept()).toBe("an older draft")
})

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 320, height: 700 },
    hasTouch: true,
    isMobile: true,
  })

  test("two rows while the cursor is in it or it holds text", async ({
    page,
  }) => {
    await open(page)
    expect([await height(page), await rows(page)]).toEqual([48, 1])
    await box(page).focus()
    expect([await height(page), await rows(page)]).toEqual([76, 2])
    await box(page).blur()
    expect([await height(page), await rows(page)]).toEqual([48, 1])
    await box(page).fill("kept")
    await box(page).blur()
    expect([await height(page), await rows(page)]).toEqual([76, 2])
    await page.getByRole("button", { name: "Send" }).click()
    await expect(box(page)).toHaveValue("")
    await expect(box(page)).not.toBeFocused()
    await expect.poll(() => height(page)).toBe(48)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true)
  })
})

test("Enter that ends an input method's word sends nothing", async ({
  page,
}) => {
  await open(page)
  await box(page).fill("ni hao")
  await box(page).dispatchEvent("keydown", { key: "Enter", isComposing: true })
  await page.waitForTimeout(300)
  await expect(page.locator("[data-entry=learner]")).toHaveCount(0)
  await box(page).press("Enter")
  await expect(page.locator("[data-entry=learner]")).toHaveCount(1)
})
