import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { seed, startPlato } from "./v3-subjects-server"

// Wireframes B, "A new subject fails".

let plato: Awaited<ReturnType<typeof startPlato>>
test.beforeEach(async () => {
  plato = await startPlato()
})
test.afterEach(() => plato.close())

const TEXT = "Couldn’t add a subject. Try again."
const message = (page: Page) =>
  page.locator("[data-sonner-toast]", { hasText: TEXT })
const plus = (page: Page) =>
  page.getByRole("button", { name: "New subject" }).first()
const fail = (page: Page) =>
  page.route("**/api/chat", (route) =>
    route.fulfill({ status: 500, body: "no" })
  )

for (const width of [1280, 700, 390, 320])
  test(`a new subject that fails says so at the bottom, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await fail(page)
    await page.goto(`${plato.url}/chat`)
    await plus(page).click()
    await expect(message(page)).toBeVisible()
    await expect(page).toHaveURL(`${plato.url}/chat`)
    // Once it has slid in.
    const place = async () => {
      const box = (await message(page).boundingBox())!
      return [box.x, box.width, 800 - box.y - box.height].map(Math.round)
    }
    if (width < 768) {
      const tabs = (await page.locator("[data-slot=phone-tabs]").boundingBox())!
      await expect
        .poll(place)
        .toEqual([16, width - 32, Math.round(800 - tabs.y) + 16])
    } else
      await expect.poll(place).toEqual([256 + (width - 256 - 356) / 2, 356, 24])
    expect(await axe(page)).toEqual([])
    // By itself.
    await expect(message(page)).toHaveCount(0, { timeout: 7_000 })
  })

test("no answer is a failure too, and the next press takes the message away", async ({
  page,
}) => {
  const ids: string[] = []
  await page.route("**/api/chat", (route) => {
    // Never answered.
    ids.push((route.request().postDataJSON() as { id: string }).id)
  })
  await page.goto(`${plato.url}/chat`)
  await plus(page).click()
  await expect(message(page)).toBeVisible({ timeout: 8_000 })
  await plus(page).click()
  await expect(message(page)).toHaveCount(0, { timeout: 1_500 })
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe(ids[0])
})

test("opening a subject takes the message away", async ({ page }) => {
  seed(plato.db, "rust", "Rust", Date.now())
  await fail(page)
  await page.goto(`${plato.url}/chat`)
  await plus(page).click()
  await expect(message(page)).toBeVisible()
  await page.locator('main a[href="/chat/chat-rust"]').click()
  await expect(page).toHaveURL(`${plato.url}/chat/chat-rust`)
  await expect(message(page)).toHaveCount(0, { timeout: 1_500 })
})

for (const [name, status] of [
  ["success", 200],
  ["failure", 500],
] as const)
  test(`a late ${name} after a subject was opened changes nothing`, async ({
    page,
  }) => {
    seed(plato.db, "rust", "Rust", Date.now())
    let answered = false
    await page.route("**/api/chat", async (route) => {
      await new Promise((ok) => setTimeout(ok, 2000))
      if (status === 200) await route.continue()
      else await route.fulfill({ status, body: "no" })
      answered = true
    })
    await page.goto(`${plato.url}/chat`)
    await plus(page).click()
    await page.locator('main a[href="/chat/chat-rust"]').click()
    await expect.poll(() => answered).toBe(true)
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(`${plato.url}/chat/chat-rust`)
    // Counted once: a retried assertion would pass when the message times out.
    expect(await message(page).count()).toBe(0)
  })

test("a late failure shows on Settings, reached meanwhile", async ({
  page,
}) => {
  await page.route("**/api/chat", async (route) => {
    await new Promise((ok) => setTimeout(ok, 2000))
    await route.fulfill({ status: 500, body: "no" })
  })
  await page.goto(`${plato.url}/chat`)
  await plus(page).click()
  await page.getByRole("link", { name: "Settings" }).first().click()
  await expect(page).toHaveURL(`${plato.url}/chat/settings`)
  await expect(message(page)).toBeVisible()
})

test("a passcode that has run out is asked for, with no message", async ({
  page,
}) => {
  await page.route("**/api/chat", (route) =>
    route.fulfill({ status: 401, body: "{}" })
  )
  await page.goto(`${plato.url}/chat`)
  // With a passcode still good, /unlock sends the learner straight back.
  const asked = page.waitForRequest(/\/unlock\?next=%2Fchat$/)
  await plus(page).click()
  await asked
  await expect(page).toHaveURL(`${plato.url}/chat`)
  await page.waitForTimeout(500)
  expect(await message(page).count()).toBe(0)
})
