import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.1 T005: the box goes down with the phone's keyboard (D70). The app's part
// is played by events of its names and by a window that gets taller.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH, viewport: { width: 390, height: 500 } })

const server = chatServer()

const WITH_KEYBOARD = { width: 390, height: 500 }
const WITHOUT = { width: 390, height: 844 }

async function open(page: Page) {
  const { url } = await server.start()
  const id = await newChat(url, "keyboard-subject-1")
  await page.goto(`${url}/chat/${id}`)
  await expect(page.getByRole("textbox", { name: "Your message" })).toBeVisible()
}

const tell = (page: Page, name: string, detail?: unknown) =>
  page.evaluate(
    ([name, detail]) =>
      void window.dispatchEvent(
        new CustomEvent(name as string, { detail: detail as unknown })
      ),
    [name, detail]
  )

/** The window gets its size, and the page has heard it. */
async function resize(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size)
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
  )
}

const bar = (page: Page) => page.locator("[data-slot=chat-bar]")
const moves = (page: Page) =>
  bar(page).evaluate((el) => el.getAnimations().length)
const bottom = (page: Page) =>
  bar(page).evaluate((el) => Math.round(el.getBoundingClientRect().bottom))

/** Where the bar's lower edge is at 11 times of its moves, start to end. */
const path = (page: Page) =>
  bar(page).evaluate((el) => {
    const all = el.getAnimations()
    for (const move of all) move.pause()
    return Array.from({ length: 11 }, (_, i) => {
      for (const move of all)
        move.currentTime =
          (Number(move.effect!.getTiming().duration) * i) / 10
      return Math.round(el.getBoundingClientRect().bottom)
    })
  })

test("the box starts where it was and only goes down @webkit", async ({
  page,
}) => {
  await open(page)
  await tell(page, "plato-keyboard-hide", 60_000)
  await resize(page, WITHOUT)
  const at = await path(page)
  expect(at[0]).toBe(WITH_KEYBOARD.height)
  expect(at[10]).toBe(WITHOUT.height)
  expect(at).toEqual([...at].sort((a, b) => a - b))
})

test("a small step and then a large one add up @webkit", async ({ page }) => {
  await open(page)
  await tell(page, "plato-keyboard-hide", 60_000)
  await resize(page, { width: 390, height: 503 })
  await resize(page, WITHOUT)
  expect(await moves(page)).toBe(2)
  // Both have only just begun.
  expect(await bottom(page)).toBeLessThan(WITH_KEYBOARD.height + 20)
})

test("a window that grew before the page was told moves nothing", async ({
  page,
}) => {
  await open(page)
  await resize(page, WITHOUT)
  await tell(page, "plato-keyboard-hide", 60_000)
  expect(await moves(page)).toBe(0)
  expect(await bottom(page)).toBe(WITHOUT.height)
})

for (const [name, detail] of [
  ["0", 0],
  ["missing", undefined],
  ["not a number", "383"],
] as const)
  test(`a time that is ${name} moves nothing`, async ({ page }) => {
    await open(page)
    await tell(page, "plato-keyboard-hide", detail)
    await resize(page, WITHOUT)
    expect(await moves(page)).toBe(0)
    expect(await bottom(page)).toBe(WITHOUT.height)
  })

for (const name of ["plato-keyboard-hidden", "plato-keyboard-show"])
  test(`${name} ends the move and takes no later one`, async ({ page }) => {
    await open(page)
    await tell(page, "plato-keyboard-hide", 60_000)
    await resize(page, { width: 390, height: 700 })
    expect(await moves(page)).toBe(1)
    await tell(page, name)
    expect(await moves(page)).toBe(0)
    expect(await bottom(page)).toBe(700)
    await resize(page, WITHOUT)
    expect(await moves(page)).toBe(0)
  })

test("a turned phone and a window that was not told move nothing", async ({
  page,
}) => {
  await open(page)
  await resize(page, WITHOUT)
  expect(await moves(page)).toBe(0)
  await resize(page, WITH_KEYBOARD)
  await tell(page, "plato-keyboard-hide", 60_000)
  await resize(page, { width: 844, height: 844 })
  expect(await moves(page)).toBe(0)
})
